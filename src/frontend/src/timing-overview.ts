// How long cases take and where the waiting happens, read from the opened
// log, so the Timing view answers before any setting is touched (round KP).
import type { DurationWords } from "./report-charts";
import type { MineraExport, Trace } from "./types";
import { onlyFewSlow } from "./far-longer";
import { eventsIn } from "./lean-cases";
import { parseInstant } from "./log-clock";
import { eventTimes } from "./attribute-breakdown";
import { calendarSeconds } from "./calendar-seconds";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";
import { ascending, inOrder } from "./sorted";

/** Milliseconds since the epoch, or NaN; tolerates more than three fraction digits. */
export function parseTime(text: string): number {
  return parseInstant(text) ?? NaN;
}

export interface CaseDuration { caseId: string; seconds: number; events: number; }

/** Seconds from one instant (epoch ms) to a later one: on the calendar, or (round LM-C8) in working hours only. */
export type Measure = (start: number, end: number) => number;
export { calendarSeconds };

/** First-to-last event duration of every case with at least one readable time. */
export const caseDurations = (traces: readonly Trace[], measure: Measure = calendarSeconds): CaseDuration[] => wholly(caseDurationSlices(traces, measure));

/** Round LM-C70: in slices, so a big log's Timing opens without a hold. */
export function caseDurationSlices(traces: readonly Trace[], measure: Measure = calendarSeconds): Slices<CaseDuration[]> {
  // Round NA: worked out once for the views that ask for it.
  return timeCasesOf(traces, [measure], () => timeCases(traces, measure));
}
const timeCasesOf = sharedSlices<CaseDuration[]>();

function* timeCases(traces: readonly Trace[], measure: Measure = calendarSeconds): Slices<CaseDuration[]> {
  const out: CaseDuration[] = [];
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      let first = Infinity, last = -Infinity;
      // Round LM-C34: the case's times as the Event log read them (parsed once a case, 0.3 s on a million events).
      for (const t of eventTimes(trace)) {
        if (!Number.isFinite(t)) continue;
        if (t < first) first = t;
        if (t > last) last = t;
      }
      if (Number.isFinite(first)) out.push({ caseId: trace.case_id, seconds: measure(first, last), events: eventsIn(trace) });
    }
  });
  return out;
}

/** The value below which `share` of the sorted values fall (nearest rank). */
export function quantile(sorted: ArrayLike<number>, share: number): number {
  if (!sorted.length) return NaN;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1));
  return sorted[rank];
}

/** The middle of the sorted values, halfway between the two middle ones of an even number (as every other typical time in Minera). */
export function middleOf(sorted: ArrayLike<number>): number {
  const size = sorted.length, mid = size >> 1;
  return !size ? NaN : size % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface DurationSummary { count: number; median: number; mean: number; p90: number; max: number; instant: number; }

export function summarizeDurations(durations: readonly CaseDuration[]): DurationSummary | null {
  if (!durations.length) return null;
  // Round LM-C70: numbers in a typed array sort several times faster than with a comparison (150,000 cases: 90 -> 10 ms).
  const sorted = inOrder(Float64Array.from(durations, d => d.seconds));
  return {
    count: sorted.length,
    median: middleOf(sorted),
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p90: quantile(sorted, 0.9),
    max: sorted[sorted.length - 1],
    instant: sorted.filter(s => s === 0).length,
  };
}

export interface DurationBucket { label: string; from: number; to: number; count: number; /** Round LM-C166: those of them that leave off on the way (`leaversIn`). */ left?: number; }

/** The bands with how many of each one's cases are among `ids`. */
export function leaversIn(buckets: readonly DurationBucket[], durations: readonly CaseDuration[], ids: ReadonlySet<string>): DurationBucket[] {
  return buckets.map((band, at) => ({ ...band, left: durations.reduce((sum, { caseId, seconds }) => sum + (ids.has(caseId) && seconds >= band.from && (seconds < band.to || at === buckets.length - 1) ? 1 : 0), 0) }));
}

const STEPS: [number, string][] = [[0, "0"], [60, "1 min"], [3600, "1 hour"], [86400, "1 day"], [7 * 86400, "1 week"], [30 * 86400, "30 days"], [91 * 86400, "3 months"], [365 * 86400, "1 year"]];

// Round LM-C37: a log of dates (fines, hospital and ERP extracts) has whole days between its events: a case is done
// the same day or takes days, so the minute and hour bands are always empty ("under 1 min" held its same-day cases).
const DAY_STEPS = STEPS.filter(([from]) => from === 0 || from >= 86400);

// Round LM-C144: rescues of 20 minutes to 3 hours stood in two bands, "1 min – 1 hour" and "1 hour – 1 day": where two hold nearly all the cases, each is parted.
const FINE_STEPS: [number, string][] = [[0, "0"], [60, "1 min"], [5 * 60, "5 min"], [15 * 60, "15 min"], [30 * 60, "30 min"], [3600, "1 hour"], [2 * 3600, "2 hours"], [4 * 3600, "4 hours"], [8 * 3600, "8 hours"], [86400, "1 day"], [2 * 86400, "2 days"], [4 * 86400, "4 days"],
  [7 * 86400, "1 week"], [14 * 86400, "2 weeks"], [30 * 86400, "30 days"], [61 * 86400, "2 months"], [91 * 86400, "3 months"], [182 * 86400, "6 months"], [365 * 86400, "1 year"], [730 * 86400, "2 years"]];
const FINE_DAY_STEPS = FINE_STEPS.filter(([from]) => from === 0 || from >= 86400);
// Round LM-C148: the calls of a program are done in milliseconds: all 900 stood in "under 1 min".
const QUICK_STEPS: [number, string][] = [[0, "0"], [0.001, "1 ms"], [0.01, "10 ms"], [0.1, "100 ms"], [1, "1 s"], [10, "10 s"], [60, "1 min"]];
const FINE_QUICK_STEPS: [number, string][] = [[0, "0"], [0.001, "1 ms"], [0.002, "2 ms"], [0.005, "5 ms"], [0.01, "10 ms"], [0.02, "20 ms"], [0.05, "50 ms"], [0.1, "100 ms"], [0.2, "200 ms"], [0.5, "500 ms"],
  [1, "1 s"], [2, "2 s"], [5, "5 s"], [10, "10 s"], [30, "30 s"], [60, "1 min"]];
/** The part of the cases two bands hold when they are parted, and the most bands there may be then. */
const IN_TWO = 0.95, FINE_BANDS = 12;

/**
 * Round LM-C39: the cases of one of `buckets` (as durationBuckets,
 * workingBuckets or the even bands counted them: from its lower bound up to
 * the next band's, the longest in the last band).
 */
export function bandCaseIds(durations: readonly CaseDuration[], buckets: readonly DurationBucket[], band: DurationBucket): string[] {
  const at = buckets.indexOf(band);
  if (at < 0) return [];
  const last = buckets.length - 1;
  const ids: string[] = [];
  for (const d of durations) {
    let index = buckets.findIndex(b => d.seconds >= b.from && d.seconds < b.to);
    if (index < 0) index = d.seconds >= buckets[last].from ? last : 0;
    if (index === at) ids.push(d.caseId);
  }
  return ids;
}

/** The cases in each of the bands that begin at `steps`, from the first to the last that has cases. */
function bandsOf(durations: readonly CaseDuration[], steps: readonly [number, string][], dateOnly: boolean): DurationBucket[] {
  const bands: DurationBucket[] = steps.map(([from, name], i) => {
    const next = steps[i + 1];
    const label = i === 0 ? (dateOnly ? "same day" : `under ${next[1]}`) : next ? `${name} – ${next[1]}` : `over ${name}`;
    return { label, from, to: next ? next[0] : Infinity, count: 0 };
  });
  for (const d of durations) {
    const band = bands.find(b => d.seconds >= b.from && d.seconds < b.to) ?? bands[bands.length - 1];
    band.count++;
  }
  const first = bands.findIndex(b => b.count > 0);
  if (first < 0) return [];
  let last = bands.length - 1;
  while (last > first && bands[last].count === 0) last--;
  return bands.slice(first, last + 1);
}

/**
 * Cases per human duration band (under a minute, a minute to an hour, …),
 * keeping only the bands from the first to the last one that has cases.
 * On a log of dates (`dateOnly`) the bands start with "same day", then whole days.
 */
export function durationBuckets(durations: readonly CaseDuration[], dateOnly = false): DurationBucket[] {
  const usual = usualBuckets(durations, dateOnly);
  return flatter(usual, durations, () => cutBuckets(durations, dateOnly)) ?? usual;
}

function usualBuckets(durations: readonly CaseDuration[], dateOnly: boolean): DurationBucket[] {
  const quick = !dateOnly && durations.length >= 10 && durations.every(d => d.seconds < 60) && durations.some(d => d.seconds > 0);
  const bands = bandsOf(durations, dateOnly ? DAY_STEPS : quick ? QUICK_STEPS : STEPS, dateOnly);
  if (!bands.length) return bands;
  // When most cases share one band (helpdesk: all 4,580 within "30 days – 3
  // months") the bands say nothing: even steps from the shortest case to the
  // longest show the spread instead.
  const peak = Math.max(...bands.map(b => b.count));
  if (durations.length >= 10 && peak > durations.length * 0.6) {
    const even = evenBuckets(durations, dateOnly);
    // Round LM-C65: not where a few cases run on for years: even steps would put all the others in the first one.
    if (even && Math.max(...even.map(b => b.count)) < peak) return even;
  }
  const [most = 0, second = 0] = bands.map(b => b.count).sort((a, b) => b - a);
  // Not where a few cases run on for years: the bands between would all be empty.
  if (durations.length >= 10 && most + second >= durations.length * IN_TWO && bands.every(b => b.count > 0)) {
    const fine = bandsOf(durations, dateOnly ? FINE_DAY_STEPS : quick ? FINE_QUICK_STEPS : FINE_STEPS, dateOnly);
    if (fine.length > bands.length && fine.length <= FINE_BANDS) return fine;
  }
  return bands;
}

const NICE_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 5, 10, 15, 30, 60, 5 * 60, 10 * 60, 15 * 60, 30 * 60, 3600, 2 * 3600, 3 * 3600, 6 * 3600, 12 * 3600,
  86400, 2 * 86400, 3 * 86400, 7 * 86400, 14 * 86400, 28 * 86400, 91 * 86400, 182 * 86400, 365 * 86400];

// Round LM-C85: bands of two weeks are counted in days ("14 – 28 days"), as the typical and longest times over them.
const STEP_UNITS: [number, string, string][] = [[365 * 86400, "year", "years"], [91 * 86400 / 3, "month", "months"], [86400, "day", "days"], [3600, "hour", "hours"], [60, "min", "min"], [1, "s", "s"]];

/** A duration in round words, in the largest unit that divides `unitOf` (default: the duration itself): "15 min", "6 hours", "14 days", "3 months". */
export function stepLabel(seconds: number, unitOf = seconds): string {
  if (seconds === 0) return "0";
  if (unitOf < 1) return `${Math.round(seconds * 1_000_000) / 1000} ms`;
  const [size, one, many] = STEP_UNITS.find(([size]) => unitOf % size === 0 && unitOf >= size) ?? STEP_UNITS[STEP_UNITS.length - 1];
  const value = Math.round(seconds / size * 100) / 100;
  return `${value} ${value === 1 ? one : many}`;
}

/**
 * Round LM-C39: a band's bound in the step's unit, or past 99 of them with
 * the hours (days) first, all bounds up to `most` alike: "18 h 30 min", not "1110 min", on cases of a day
 * banded by half hours; "30 hours" stays.
 */
export function boundLabel(seconds: number, step: number, most = seconds): string {
  for (const [big, bigName, small, smallName] of [[86400, "days", 3600, "h"], [3600, "h", 60, "min"]] as const) {
    // Only where the step's unit would run past 99 ("30 hours" stays).
    if (step >= big || step % small !== 0 || most / small < 100) continue;
    const whole = Math.floor(seconds / big), rest = Math.round((seconds - whole * big) / small);
    if (!whole) return stepLabel(seconds, step);
    const head = bigName === "days" ? `${whole} ${whole === 1 ? "day" : "days"}` : `${whole} h`;
    return rest ? `${head} ${rest} ${smallName}` : head;
  }
  return stepLabel(seconds, step);
}

const AMOUNT = /^([\d.]+)(?: (\S+?)s?)?$/;
/** "30 – 33 days" for "30 days" and "33 days"; both units where they differ ("5 days – 5 days 6 h"). */
function bandLabel(from: string, to: string): string {
  const low = AMOUNT.exec(from), high = AMOUNT.exec(to);
  return low && high && (!low[2] || low[2] === high[2]) ? `${low[1]} – ${to}` : `${from} – ${to}`;
}

/** At most twelve bins of one round width from the shortest case to the longest; null when all take the same time. */
function evenBuckets(durations: readonly CaseDuration[], dateOnly = false): DurationBucket[] | null {
  let min = Infinity, max = -Infinity;
  for (const d of durations) { if (d.seconds < min) min = d.seconds; if (d.seconds > max) max = d.seconds; }
  if (!(max > min)) return null;
  // A log of dates in whole days at least ("0 hours – 6 hours" says nothing there).
  const sizes = dateOnly ? NICE_STEPS.filter(size => size >= 86400) : NICE_STEPS;
  const step = sizes.find(size => Math.floor(max / size) - Math.floor(min / size) + 1 <= 12) ?? sizes[sizes.length - 1];
  const start = Math.floor(min / step) * step;
  const bins = Math.floor(max / step) - Math.floor(min / step) + 1;
  const out: DurationBucket[] = Array.from({length: bins}, (_, i) => {
    const from = start + i * step, to = from + step;
    // One unit for every bar, the step's, named once: "39 – 42 days".
    return {label: bandLabel(boundLabel(from, step, start + bins * step), boundLabel(to, step, start + bins * step)), from, to, count: 0};
  });
  for (const d of durations) out[Math.min(bins - 1, Math.floor((d.seconds - start) / step))].count++;
  return out;
}

/**
 * Round LM-C192: the bands of the 95 in 100 cases that take least time, and one open band with the rest, where a few that run
 * on for long leave the even ones empty: 868 of 900 operations stood in "0 – 6 hours" and "6 – 12 hours" for 32 patients who
 * went to intensive care, and two in three orders in "1 week – 30 days". Null where that is all of them.
 */
function cutAt(durations: readonly CaseDuration[], sizes: readonly number[]): { step: number; start: number; bins: number; top: number } | null {
  const sorted = inOrder(Float64Array.from(durations, d => d.seconds)), min = sorted[0], high = quantile(sorted, 0.95);
  if (!(high > min)) return null;
  const step = sizes.find(size => Math.floor(high / size) - Math.floor(min / size) + 1 <= CUT_BANDS);
  if (step === undefined) return null;
  const start = Math.floor(min / step) * step, bins = Math.floor(high / step) - Math.floor(min / step) + 1, top = start + bins * step;
  return sorted[sorted.length - 1] >= top ? { step, start, bins, top } : null;
}
/**
 * Round RE: twelve bands, and where two hold three in four: 2,387 of 2,600 account openings stood in "1 day – 1 week" and "1 week – 30 days",
 * and nowhere that 142 of them run into the 30 days after which an application expires.
 * Bands of one width below the open one at most, and how much flatter the bands must be than the others for them to be taken; the part of the cases that may be over well within the first.
 */
const CUT_BANDS = 12, FLATTER = 0.8, QUICK = 0.2, IN_FEW = 0.75;

/**
 * The cut bands, where one of the `usual` ones holds more than half of the cases, or two three in four, and they spread them better. Not where many
 * cases are over in a small part of the first of them: 1,740 of 7,554 problems solved within the hour, most others in weeks.
 */
function flatter(usual: readonly DurationBucket[], durations: readonly CaseDuration[], cut: () => DurationBucket[] | null): DurationBucket[] | null {
  const [most = 0, second = 0] = usual.map(b => b.count).sort((a, b) => b - a);
  if (durations.length < 10 || most <= durations.length / 2 && most + second < IN_FEW * durations.length) return null;
  const short = cut();
  if (!short || Math.max(...short.map(b => b.count)) > FLATTER * most) return null;
  const quick = usual.reduce((sum, b) => sum + (b.to < short[0].to - short[0].from ? b.count : 0), 0);
  return quick <= QUICK * durations.length ? short : null;
}

/** The bands of `cutAt` with their cases, each named by its bounds. */
function cutBands(durations: readonly CaseDuration[], { step, start, bins, top }: NonNullable<ReturnType<typeof cutAt>>, name: (from: number, to: number) => string, over: string): DurationBucket[] {
  const out: DurationBucket[] = Array.from({length: bins}, (_, i) => ({label: name(start + i * step, start + (i + 1) * step), from: start + i * step, to: start + (i + 1) * step, count: 0}));
  out.push({label: over, from: top, to: Infinity, count: 0});
  for (const d of durations) out[Math.min(bins, Math.floor((d.seconds - start) / step))].count++;
  return out;
}

function cutBuckets(durations: readonly CaseDuration[], dateOnly: boolean): DurationBucket[] | null {
  const cut = cutAt(durations, dateOnly ? NICE_STEPS.filter(size => size >= 86400) : NICE_STEPS), bound = (seconds: number) => boundLabel(seconds, cut!.step, cut!.top);
  return cut && farBand(cutBands(durations, cut, (from, to) => bandLabel(bound(from), bound(to)), `${bound(cut.top)} or more`), durations, dateOnly);
}

/** Round QS: the few cases far above all others in a band of their own: 132 payouts of six weeks stood with 37 of 16 days in "15 days 12 h or more". */
function farBand(bands: DurationBucket[], durations: readonly CaseDuration[], dateOnly: boolean): DurationBucket[] {
  const open = bands[bands.length - 1], sorted = Float64Array.from(durations, ({ seconds }) => seconds).sort(), far = sorted.length < FAR_AMONG ? null : onlyFewSlow(sorted);
  if (far === null) return bands;
  const unit = [86400, 3600, 60, 1].find((size) => far >= 2 * size && !(dateOnly && size < 86400)), from = unit ? Math.floor(far / unit) * unit : 0;
  if (!(from > open.from)) return bands;
  const count = durations.reduce((sum, { seconds }) => sum + (seconds >= from ? 1 : 0), 0), name = stepLabel(from, unit);
  if (count === open.count) {
    // Round RE: nobody between: the open band begins at a round number, "15 days or more", not "14 days 22 h or more".
    const whole = Math.ceil(open.from / unit!) * unit!, last = bands[bands.length - 2], round = stepLabel(whole, unit);
    return whole === open.from ? bands : [...bands.slice(0, -2), { ...last, label: bandLabel(boundLabel(last.from, last.to - last.from, open.from), round), to: whole }, { ...open, label: `${round} or more`, from: whole }];
  }
  return [...bands.slice(0, -1), { ...open, label: `${open.label.replace(/ or more$/, "")} – ${name}`, to: from, count: open.count - count }, { label: `${name} or more`, from, to: Infinity, count }];
}
const FAR_AMONG = 100;

export interface WaitingStep { from: string; to: string; count: number; median: number; mean: number; total: number; share: number; }

/** Directly-follows steps ranked by the total time cases spend between them. */
export function waitingSteps(data: MineraExport, limit = 8): WaitingStep[] {
  const edges = data.performance?.edges ?? [];
  const all = edges.reduce((sum, e) => sum + (Number.isFinite(e.stats.total) ? e.stats.total : 0), 0);
  return edges.filter(e => e.stats.count > 0 && Number.isFinite(e.stats.total) && e.stats.total > 0)
    .map(e => ({ from: data.activities[e.source]?.name ?? "?", to: data.activities[e.target]?.name ?? "?", count: e.stats.count, median: e.stats.median, mean: e.stats.mean, total: e.stats.total, share: all > 0 ? e.stats.total / all : 0 }))
    .sort((a, b) => b.total - a.total || a.from.localeCompare(b.from)).slice(0, limit);
}

/**
 * Round LM-C8: the waits between steps that follow each other directly,
 * from the cases themselves (in working hours, say), ranked like
 * waitingSteps' server figures: a step back in time waits 0.
 */
export const traceWaits = (data: Pick<MineraExport, "activities">, traces: readonly Trace[], measure: Measure, limit = 8): WaitingStep[] => wholly(traceWaitSlices(data, traces, measure, limit));

export function* traceWaitSlices(data: Pick<MineraExport, "activities">, traces: readonly Trace[], measure: Measure, limit = 8): Slices<WaitingStep[]> {
  const pairs = new Map<string, {from: number; to: number; values: number[]}>();
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place], times = eventTimes(trace);
      let previous: {activity: number; time: number} | null = null;
      for (let index = 0; index < times.length; index++) {
        const event = trace.events[index], time = times[index];
        if (!Number.isFinite(time)) continue;
        if (previous) {
          const key = `${previous.activity}\u0000${event.activity}`;
          let entry = pairs.get(key);
          if (!entry) pairs.set(key, entry = {from: previous.activity, to: event.activity, values: []});
          entry.values.push(time > previous.time ? measure(previous.time, time) : 0);
        }
        previous = {activity: event.activity, time};
      }
    }
  });
  const rows = [...pairs.values()].map(entry => ({...entry, total: entry.values.reduce((a, b) => a + b, 0)})).filter(row => row.total > 0);
  const all = rows.reduce((sum, row) => sum + row.total, 0), found: WaitingStep[] = [];
  for (const row of rows) {
    yield;
    const sorted = ascending(row.values), mid = sorted.length >> 1;
    found.push({from: data.activities[row.from]?.name ?? "?", to: data.activities[row.to]?.name ?? "?", count: row.values.length,
      median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2, mean: row.total / row.values.length, total: row.total, share: row.total / all});
  }
  return found.sort((a, b) => b.total - a.total || a.from.localeCompare(b.from)).slice(0, limit);
}

/** The slowest cases, longest first. */
export function slowestCases(durations: readonly CaseDuration[], limit = 10): CaseDuration[] {
  // Round LM-C70: only those as long as the `limit`th longest are put in order.
  const least = durations.length > limit ? inOrder(Float64Array.from(durations, d => d.seconds))[durations.length - limit] : -Infinity;
  return durations.filter(d => !(d.seconds < least)).sort((a, b) => b.seconds - a.seconds || a.caseId.localeCompare(b.caseId)).slice(0, limit);
}

/**
 * A headline duration in words: "47 minutes", "5.4 days", "113 days".
 * Round LM-C151: in days up to two years, as formatDuration counts them. Months from a hundred days on put "3.5 months"
 * beside "96.4 days" in one row, and "45.5 days longer: 3.8 months, 69.9 days before" had to be worked out.
 * Round LM-C85: from one of a unit on (days up to a hundred to the tenth), the same amounts as the KPIs and tables of
 * the other views (formatDuration): "2 weeks" stood for the Event log's 13.8 days, and "typically 2.3 weeks, the
 * others 13 days" or "2.6 days" beside "33 hours" had to be worked out.
 */
export function longDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 0.00995) return seconds === 0 ? "0 seconds" : seconds < 0.001 ? "under a millisecond" : `${Math.round(seconds * 10_000) / 10} ms`;
  if (seconds < 0.9995) return `${Math.round(seconds * 1000)} ms`;
  // Judged on the shown (rounded) value, so 59.98 minutes read "1 hour"; no "0.3 years".
  const shownIn = (size: number) => Math.round(seconds / size * 10) / 10;
  const [size, name]: [number, string] = shownIn(YEAR_SECONDS) >= 2 ? [YEAR_SECONDS, "year"] : shownIn(86400) >= 1 ? [86400, "day"]
    : shownIn(3600) >= 1 ? [3600, "hour"] : shownIn(60) >= 1 ? [60, "minute"] : [1, "second"];
  const value = seconds / size, whole = value >= (name === "day" ? 100 : 10);
  const shown = String(whole ? Math.round(value) : Math.round(value * 10) / 10);
  return `${shown} ${name}${shown === "1" ? "" : "s"}`;
}
const YEAR_SECONDS = 365.25 * 86400;
/** Round LM-C174: the same in a table's cell, a dash where there is none: "4.2h" stood beside "33 minutes" in one row. */
export const durationCell = (seconds: number | null | undefined): string => seconds === null || seconds === undefined ? "—" : longDuration(seconds);

/**
 * Round LM-C37: a duration on a log of dates, where events are whole days apart: in days ("1 day",
 * "0.4 days" for an average, not "10 hours"), "under a day" for none, from a day on as longDuration.
 * Round LM-C321: "same day" read crookedly in a sentence: "typically wait 28.5 days …, the others same day".
 */
export function dayDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds >= 86400) return longDuration(seconds);
  const shown = String(Math.round(seconds / 8640) / 10);
  return shown === "0" ? "under a day" : `${shown} day${shown === "1" ? "" : "s"}`;
}

/**
 * Round LM-C308: the same on a log where some steps have only their day and others a time of day, as an appointment beside the moment it was booked: such a step on
 * the day itself came "0 seconds" after the one before it.
 */
export const dayStepDuration = (seconds: number): string => seconds === 0 ? "under a day" : longDuration(seconds);

/**
 * Round LM-C8: a working-time duration in words: minutes, then "working
 * hours", then "working days" of the schedule's day (`dayHours`, 8 for
 * Mon-Fri 09:00-17:00), so 70 working hours read "8.8 working days", not the
 * "2.9 days" of the calendar.
 */
export function workingDuration(seconds: number, dayHours: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 3600) return longDuration(seconds);
  const round = (value: number) => value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
  const hours = seconds / 3600;
  if (!(dayHours > 0) || hours < 2 * dayHours) return `${round(hours)} working hour${round(hours) === "1" ? "" : "s"}`;
  const days = round(hours / dayHours);
  return `${days} working day${days === "1" ? "" : "s"}`;
}

/** Round LM-C245: the same as a function that says how long a day is: charts of times are drawn in these days. */
export const workingWords = (dayHours: number): DurationWords => Object.assign((seconds: number) => workingDuration(seconds, dayHours), { dayHours });

const WORKING_STEPS = [60, 5 * 60, 15 * 60, 30 * 60, 3600, 2 * 3600, 4 * 3600], WORKING_DAYS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

/** Cases per band of working time, at most twelve bands of one round width ("4 h – 8 h of work"; round LM-C128: "10 – 20 working days", as the figures above them say it). */
export function workingBuckets(durations: readonly CaseDuration[], dayHours = 8): DurationBucket[] {
  if (!durations.length) return [];
  let min = Infinity, max = -Infinity;
  for (const d of durations) { if (d.seconds < min) min = d.seconds; if (d.seconds > max) max = d.seconds; }
  const day = dayHours > 0 ? dayHours * 3600 : 8 * 3600, sizes = [...WORKING_STEPS.filter((size) => size < day), ...WORKING_DAYS.map((days) => days * day)];
  const step = sizes.find(size => Math.floor(max / size) - Math.floor(min / size) + 1 <= 12) ?? sizes[sizes.length - 1];
  const start = Math.floor(min / step) * step, bins = Math.floor(max / step) - Math.floor(min / step) + 1;
  const count = (days: number) => Math.round(days).toLocaleString("en-US"), label = (seconds: number, step: number) => step < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} h`;
  const name = (from: number, to: number, step: number) => step >= day ? `${count(from / day)} – ${count(to / day)} working day${to === day ? "" : "s"}` : `${label(from, step)} – ${label(to, step)}${step < 3600 ? "" : " of work"}`;
  const out: DurationBucket[] = Array.from({length: bins}, (_, i) => ({label: name(start + i * step, start + (i + 1) * step, step), from: start + i * step, to: start + (i + 1) * step, count: 0}));
  for (const d of durations) out[Math.min(bins - 1, Math.floor((d.seconds - start) / step))].count++;
  return flatter(out, durations, () => {
    const cut = cutAt(durations, sizes);
    return cut && cutBands(durations, cut, (from, to) => name(from, to, cut.step), cut.step >= day ? `${count(cut.top / day)} working day${cut.top === day ? "" : "s"} or more` : `${label(cut.top, cut.step)}${cut.step < 3600 ? "" : " of work"} or more`);
  }) ?? out;
}
