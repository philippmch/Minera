// The everyday temporal profile of the open log (Behavior view): the typical
// time between every two steps of a case and the cases whose timing is
// unusual. Round KO: the view used to show only the native form, and
// checking a real log against its own profile failed because the profile
// (40 KB on receipt.xes) went into the URL. The profile now travels as the
// request body.

import { backendFetch } from "./backend-fetch";
import { readNativeResponse } from "./native-response";
import type { TemporalConformanceDeviation } from "./types";

/** [source, target, mean seconds, standard deviation seconds], as the server returns it. */
export type ProfileTuple = [string, string, number, number];

export interface TemporalPair {
  source: string;
  target: string;
  /** How often the target follows the source in a case (eventually, not only directly). */
  cases: number;
  mean: number;
  deviation: number;
}

export type PairOrder = "common" | "longest" | "variable";

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

async function behaviorRequest(params: Record<string, string>, body: string | null, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const path = "/api/analyze-behavior?" + new URLSearchParams({ ...params, variant: "log", include_traces: "false" });
  const response = await backendFetch(path, { method: "POST", signal, ...(body === null ? {} : { headers: { "Content-Type": "application/json" }, body }) });
  const value = await readNativeResponse(response, { path });
  if (!response.ok || !record(value) || "error" in value) {
    const message = record(value) && typeof value.error === "string" ? value.error : `The temporal profile failed (${response.status}).`;
    throw new Error(/timestamp/i.test(message) ? `${message} The temporal profile needs a timestamp on every event.` : message);
  }
  return value;
}

/** Discovers the temporal profile of the open log; pairs carry how many cases they occur in. */
export async function discoverTemporalPairs(sourceId: string, signal?: AbortSignal): Promise<{ pairs: TemporalPair[]; profile: ProfileTuple[]; cases: number }> {
  // Round MG: profile_only=true leaves the log's analysis out of the answer
  // (BPIC 2017: 3.3 MB of variants); each pair's count comes with the
  // native entries and the case count with the source.
  const value = await behaviorRequest({ family: "temporal_profile", source_id: sourceId, profile_only: "true" }, null, signal);
  const profile = value.profile, result = value.result;
  if (!Array.isArray(profile)) throw new Error("The temporal profile came back incomplete.");
  const counts = new Map<string, number>();
  let cases: number;
  if (record(result)) {
    const activities = Array.isArray(result.activities) ? (result.activities as { name?: string }[]).map((a) => a?.name ?? "") : [];
    for (const entry of Array.isArray(result.temporal_profile) ? result.temporal_profile as { source: number; target: number; count: number }[] : [])
      counts.set(activities[entry.source] + "\u0000" + activities[entry.target], Number(entry.count));
    cases = Number(result.trace_count ?? 0);
  } else {
    const native = value.native_result, source = value.source;
    if (!record(native) || !Array.isArray(native.entries) || !record(source)) throw new Error("The temporal profile came back incomplete.");
    for (const entry of native.entries as { source?: unknown; target?: unknown; count?: unknown }[])
      if (record(entry)) counts.set(String(entry.source) + "\u0000" + String(entry.target), Number(entry.count));
    cases = Number(source.case_count ?? 0);
  }
  const pairs = (profile as ProfileTuple[]).map(([source, target, mean, deviation]) => ({ source, target, mean, deviation, cases: counts.get(source + "\u0000" + target) ?? 0 }));
  return { pairs, profile: profile as ProfileTuple[], cases };
}

/** Checks the open log against a profile; zeta is how many standard deviations count as unusual. */
export async function checkTemporalProfile(sourceId: string, profile: ProfileTuple[], zeta: number, signal?: AbortSignal): Promise<TemporalConformanceDeviation[][]> {
  const value = await behaviorRequest({ family: "temporal_conformance", source_id: sourceId, temporal_zeta: String(zeta), conformance_only: "true" }, JSON.stringify(profile), signal);
  const conformance = value.conformance;
  if (!record(conformance) || !Array.isArray(conformance.traces)) throw new Error("The timing check came back incomplete.");
  return Array.isArray(conformance.pairs) ? expandCompactConformance(conformance.pairs, conformance.traces) : conformance.traces as TemporalConformanceDeviation[][];
}

/**
 * The deviations of the server's compact answer (conformance_only=true): each
 * pair once, each trace as [case id, pair, elapsed seconds, distance, pair, ...].
 */
export function expandCompactConformance(pairs: readonly unknown[], traces: readonly unknown[]): TemporalConformanceDeviation[][] {
  return traces.map((trace) => {
    if (!Array.isArray(trace) || trace.length < 4) return [];
    const caseId = String(trace[0]), deviations: TemporalConformanceDeviation[] = [];
    for (let at = 1; at + 2 < trace.length; at += 3) {
      const pair = pairs[Number(trace[at])];
      if (!Array.isArray(pair)) throw new Error("The timing check came back incomplete.");
      deviations.push({ case_id: caseId, source: String(pair[0]), target: String(pair[1]), elapsed_seconds: Number(trace[at + 1]), standard_deviation_distance: Number(trace[at + 2]) });
    }
    return deviations;
  });
}

export function sortPairs(pairs: readonly TemporalPair[], order: PairOrder, query = ""): TemporalPair[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? pairs.filter((pair) => { const text = (pair.source + " " + pair.target).toLowerCase(); return words.every((word) => text.includes(word)); }) : [...pairs];
  const key = order === "common" ? (p: TemporalPair) => p.cases : order === "longest" ? (p: TemporalPair) => p.mean : (p: TemporalPair) => p.deviation;
  return shown.sort((a, b) => key(b) - key(a) || b.cases - a.cases || a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
}

export interface UnusualPair {
  source: string;
  target: string;
  /** Cases with this pair outside the typical range. */
  cases: number;
  longer: number;
  shorter: number;
  mean: number;
  /** The flagged case furthest from the typical time. */
  example: { caseId: string; elapsed: number; distance: number };
}

export interface UnusualTiming {
  cases: number;
  flagged: number;
  pairs: UnusualPair[];
}

/** Which pairs are off most often, and how many cases have at least one unusual pair. */
export function unusualTiming(traces: readonly (readonly TemporalConformanceDeviation[])[], pairs: readonly TemporalPair[]): UnusualTiming {
  const means = new Map(pairs.map((pair) => [pair.source + "\u0000" + pair.target, pair.mean]));
  const byPair = new Map<string, UnusualPair & { seen: Set<string> }>();
  let flagged = 0;
  traces.forEach((trace, index) => {
    if (!trace.length) return;
    flagged++;
    for (const deviation of trace) {
      const key = deviation.source + "\u0000" + deviation.target, mean = means.get(key) ?? 0;
      const caseId = String(deviation.case_id ?? `case ${index + 1}`);
      let entry = byPair.get(key);
      if (!entry) { entry = { source: deviation.source, target: deviation.target, cases: 0, longer: 0, shorter: 0, mean, example: { caseId, elapsed: deviation.elapsed_seconds, distance: deviation.standard_deviation_distance }, seen: new Set() }; byPair.set(key, entry); }
      if (entry.seen.has(caseId)) continue;
      entry.seen.add(caseId); entry.cases++;
      if (deviation.elapsed_seconds >= mean) entry.longer++; else entry.shorter++;
      if (Math.abs(deviation.standard_deviation_distance) > Math.abs(entry.example.distance)) entry.example = { caseId, elapsed: deviation.elapsed_seconds, distance: deviation.standard_deviation_distance };
    }
  });
  const list = [...byPair.values()].map(({ seen: _seen, ...pair }) => pair).sort((a, b) => b.cases - a.cases || a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
  return { cases: traces.length, flagged, pairs: list };
}

const csvCell = (value: string | number) => { const text = String(value); return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };

/** Every flagged pair of every case, one row each. */
export function unusualTimingCsv(traces: readonly (readonly TemporalConformanceDeviation[])[], pairs: readonly TemporalPair[]): string {
  const typical = new Map(pairs.map((pair) => [pair.source + "\u0000" + pair.target, pair]));
  const rows = [["case", "from", "to", "time_seconds", "typical_seconds", "standard_deviation_seconds", "standard_deviations_away"]];
  traces.forEach((trace, index) => trace.forEach((d) => {
    const pair = typical.get(d.source + "\u0000" + d.target);
    rows.push([String(d.case_id ?? `case ${index + 1}`), d.source, d.target, String(d.elapsed_seconds), String(pair?.mean ?? ""), String(pair?.deviation ?? ""), String(d.standard_deviation_distance)]);
  }));
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}
