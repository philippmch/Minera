// How long cases take and where the waiting happens, read from the opened
// log, so the Timing view answers before any setting is touched (round KP).
import type { MineraExport, Trace } from "./types";

/** Milliseconds since the epoch, or NaN; tolerates more than three fraction digits. */
export function parseTime(text: string): number {
  const direct = Date.parse(text);
  if (Number.isFinite(direct)) return direct;
  const trimmed = text.replace(/(\.\d{3})\d+/, "$1").replace(" ", "T");
  return Date.parse(trimmed);
}

export interface CaseDuration { caseId: string; seconds: number; events: number; }

/** First-to-last event duration of every case with at least one readable time. */
export function caseDurations(traces: readonly Trace[]): CaseDuration[] {
  const out: CaseDuration[] = [];
  for (const trace of traces) {
    let first = Infinity, last = -Infinity;
    for (const event of trace.events) {
      const t = parseTime(event.timestamp);
      if (!Number.isFinite(t)) continue;
      if (t < first) first = t;
      if (t > last) last = t;
    }
    if (Number.isFinite(first)) out.push({ caseId: trace.case_id, seconds: (last - first) / 1000, events: trace.events.length });
  }
  return out;
}

/** The value below which `share` of the sorted values fall (nearest rank). */
export function quantile(sorted: readonly number[], share: number): number {
  if (!sorted.length) return NaN;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1));
  return sorted[rank];
}

export interface DurationSummary { count: number; median: number; mean: number; p90: number; max: number; instant: number; }

export function summarizeDurations(durations: readonly CaseDuration[]): DurationSummary | null {
  if (!durations.length) return null;
  const sorted = durations.map(d => d.seconds).sort((a, b) => a - b);
  return {
    count: sorted.length,
    median: quantile(sorted, 0.5),
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p90: quantile(sorted, 0.9),
    max: sorted[sorted.length - 1],
    instant: sorted.filter(s => s === 0).length,
  };
}

export interface DurationBucket { label: string; from: number; to: number; count: number; }

const STEPS: [number, string][] = [[0, "0"], [60, "1 min"], [3600, "1 hour"], [86400, "1 day"], [7 * 86400, "1 week"], [30 * 86400, "30 days"], [91 * 86400, "3 months"], [365 * 86400, "1 year"]];

/**
 * Cases per human duration band (under a minute, a minute to an hour, …),
 * keeping only the bands from the first to the last one that has cases.
 */
export function durationBuckets(durations: readonly CaseDuration[]): DurationBucket[] {
  const bands: DurationBucket[] = STEPS.map(([from, name], i) => {
    const next = STEPS[i + 1];
    const label = i === 0 ? `under ${next[1]}` : next ? `${name} – ${next[1]}` : `over ${name}`;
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
  // When most cases share one band (helpdesk: all 4,580 within "30 days – 3
  // months") the bands say nothing: even steps from the shortest case to the
  // longest show the spread instead.
  const peak = Math.max(...bands.map(b => b.count));
  if (durations.length >= 10 && peak > durations.length * 0.6) {
    const even = evenBuckets(durations);
    if (even) return even;
  }
  return bands.slice(first, last + 1);
}

const NICE_STEPS = [1, 5, 10, 15, 30, 60, 5 * 60, 10 * 60, 15 * 60, 30 * 60, 3600, 2 * 3600, 3 * 3600, 6 * 3600, 12 * 3600,
  86400, 2 * 86400, 3 * 86400, 7 * 86400, 14 * 86400, 28 * 86400, 91 * 86400, 182 * 86400, 365 * 86400];

const STEP_UNITS: [number, string, string][] = [[7 * 86400, "week", "weeks"], [86400, "day", "days"], [3600, "hour", "hours"], [60, "min", "min"], [1, "s", "s"]];

/** A duration in round words, in the largest unit that divides `unitOf` (default: the duration itself): "15 min", "6 hours", "3 days", "2 weeks". */
export function stepLabel(seconds: number, unitOf = seconds): string {
  if (seconds === 0) return "0";
  const [size, one, many] = STEP_UNITS.find(([size]) => unitOf % size === 0 && unitOf >= size) ?? STEP_UNITS[STEP_UNITS.length - 1];
  const value = Math.round(seconds / size * 100) / 100;
  return `${value} ${value === 1 ? one : many}`;
}

/** At most twelve bins of one round width from the shortest case to the longest; null when all take the same time. */
function evenBuckets(durations: readonly CaseDuration[]): DurationBucket[] | null {
  let min = Infinity, max = -Infinity;
  for (const d of durations) { if (d.seconds < min) min = d.seconds; if (d.seconds > max) max = d.seconds; }
  if (!(max > min)) return null;
  const step = NICE_STEPS.find(size => Math.floor(max / size) - Math.floor(min / size) + 1 <= 12) ?? NICE_STEPS[NICE_STEPS.length - 1];
  const start = Math.floor(min / step) * step;
  const bins = Math.floor(max / step) - Math.floor(min / step) + 1;
  const out: DurationBucket[] = Array.from({length: bins}, (_, i) => {
    const from = start + i * step, to = from + step;
    // One unit for every bar, the step's: "39 days – 42 days", not "39 days – 6 weeks".
    return {label: `${stepLabel(from, step)} – ${stepLabel(to, step)}`, from, to, count: 0};
  });
  for (const d of durations) out[Math.min(bins - 1, Math.floor((d.seconds - start) / step))].count++;
  return out;
}

export interface WaitingStep { from: string; to: string; count: number; median: number; mean: number; total: number; share: number; }

/** Directly-follows steps ranked by the total time cases spend between them. */
export function waitingSteps(data: MineraExport, limit = 8): WaitingStep[] {
  const edges = data.performance?.edges ?? [];
  const all = edges.reduce((sum, e) => sum + (Number.isFinite(e.stats.total) ? e.stats.total : 0), 0);
  return edges.filter(e => e.stats.count > 0 && Number.isFinite(e.stats.total) && e.stats.total > 0)
    .map(e => ({ from: data.activities[e.source]?.name ?? "?", to: data.activities[e.target]?.name ?? "?", count: e.stats.count, median: e.stats.median, mean: e.stats.mean, total: e.stats.total, share: all > 0 ? e.stats.total / all : 0 }))
    .sort((a, b) => b.total - a.total || a.from.localeCompare(b.from)).slice(0, limit);
}

/** The slowest cases, longest first. */
export function slowestCases(durations: readonly CaseDuration[], limit = 10): CaseDuration[] {
  return [...durations].sort((a, b) => b.seconds - a.seconds || a.caseId.localeCompare(b.caseId)).slice(0, limit);
}

/** A headline duration in words: "47 minutes", "5.4 days", "9 months". */
export function longDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const units: [number, string][] = [[365.25 * 86400, "year"], [30.44 * 86400, "month"], [7 * 86400, "week"], [86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]];
  if (seconds < 1) return seconds === 0 ? "0 seconds" : "under a second";
  // Days up to two weeks, then weeks to two months, and so on: no "0.3 years".
  // Judged on the shown (rounded) value, so 47.9 hours reads "2 days" like 48.1 hours.
  const [size, name] = units.find(([size]) => Math.round(seconds / size * 10) / 10 >= 2) ?? units.find(([size]) => seconds >= size)!;
  const value = seconds / size;
  const shown = value >= 10 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
  return `${shown} ${name}${shown === "1" ? "" : "s"}`;
}
