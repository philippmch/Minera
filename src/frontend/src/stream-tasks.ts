// Round KS: everyday tasks of Transform's "Replay event streams" group. Each
// task is a ready configuration of a streaming monitor built from the open
// log (its directly-follows behaviour, its temporal profile), so replaying
// new events (or the open log itself) answers a plain question.
import { defaultStreaming, type StreamingForm, type StreamingResult } from "./streaming-workspace";
import { logFootprintFields } from "./stream-open-log";
import { type MineraExport } from "./types";

export type StreamTask = "watch" | "slow" | "order" | "model" | "other";
export const STREAM_TASKS: { id: StreamTask; label: string; blurb: string; action: string }[] = [
  { id: "slow", label: "Flag steps that take unusually long as events arrive", blurb: "Each arriving event is compared with how long the same hand-off usually takes in the open log. Steps far slower (or faster) than usual are flagged with their case.", action: "Check the events" },
  { id: "order", label: "Flag cases that leave the usual order", blurb: "Each arriving event is checked against the order of activities seen in the open log: unknown activities, unusual next steps, and cases that start or end somewhere unusual.", action: "Check the events" },
  { id: "model", label: "Check arriving events against a Petri net", blurb: "Replay the events through a process model (PNML) and see which cases do not fit it.", action: "Check the events" },
  { id: "watch", label: "Replay events and watch the process map grow", blurb: "Feed the events in time order through a streaming miner and see the process map it builds, with the cases still open at the end.", action: "Replay the events" },
  { id: "other", label: "Something else (every method, live server sessions, readers)", blurb: "", action: "" },
];
export function streamTask(id: StreamTask) { return STREAM_TASKS.find((task) => task.id === id)!; }

/** Activity names the streaming query syntax can carry (no commas, no "->", none empty; ":" breaks temporal profiles). */
function streamable(name: string, temporal = false): boolean {
  const trimmed = name.trim();
  return !!trimmed && trimmed === name && !name.includes(",") && !name.includes("->") && (!temporal || !name.includes(":"));
}

export interface StreamTaskSetup { form: StreamingForm; skipped: string[]; }

/** The streaming form a task runs, built from the open log. */
export function streamTaskForm(task: StreamTask, data: Pick<MineraExport, "activities" | "edges" | "temporal_profile">, zeta: number): StreamTaskSetup {
  const base = { ...defaultStreaming(), order: "input" as const, finalize: true };
  const names = data.activities.map((activity) => activity.name);
  if (task === "slow") {
    const skipped = new Set<string>();
    const profile: [string, string, number, number][] = [];
    for (const entry of data.temporal_profile ?? []) {
      const source = names[entry.source], target = names[entry.target];
      // A hand-off seen once (or always taking the same time) has no spread:
      // any other time would be "infinitely" unusual, so it is not checked.
      if (source === undefined || target === undefined || !(entry.standard_deviation_seconds > 0)) continue;
      if (!streamable(source, true)) { skipped.add(source); continue; }
      if (!streamable(target, true)) { skipped.add(target); continue; }
      profile.push([source, target, entry.mean_seconds, entry.standard_deviation_seconds]);
    }
    if (!profile.length) throw new Error(data.temporal_profile?.length ? "Every activity name holds a comma, \"->\" or \":\", which the stream monitor cannot read." : "The open log has no timing between steps (no timestamps), so there is nothing to compare with.");
    return { form: { ...base, method: "temporal", profile: JSON.stringify(profile), zeta: String(zeta) }, skipped: [...skipped] };
  }
  if (task === "order") {
    const fields = logFootprintFields(data);
    const skipped = names.filter((name) => !streamable(name));
    const keep = (list: string) => JSON.stringify((JSON.parse(list) as string[]).filter((name) => streamable(name)));
    const keepPairs = (list: string) => list ? JSON.stringify((JSON.parse(list) as [string, string][]).filter(([a, b]) => streamable(a) && streamable(b))) : "";
    return { form: { ...base, method: "footprints", activities: keep(fields.activities), starts: keep(fields.starts), ends: keep(fields.ends), sequence: keepPairs(fields.sequence), parallel: keepPairs(fields.parallel) === "[]" ? "" : keepPairs(fields.parallel) }, skipped };
  }
  if (task === "model") return { form: { ...base, method: "tbr" }, skipped: [] };
  return { form: { ...base, method: "dfg", finalize: false }, skipped: [] };
}

export interface SlowStep { caseId: string; from: string; to: string; took: number; usual: number | null; spread: number | null; distance: number; faster: boolean; }

/** The temporal monitor's flags as rows, most unusual first. */
export function slowSteps(result: StreamingResult, data: Pick<MineraExport, "activities" | "temporal_profile">): SlowStep[] {
  if (result.family !== "STREAMING_TEMPORAL") return [];
  const usual = new Map<string, { mean: number; sd: number }>();
  for (const entry of data.temporal_profile ?? []) {
    const source = data.activities[entry.source]?.name, target = data.activities[entry.target]?.name;
    if (source !== undefined && target !== undefined) usual.set(source + "\u0000" + target, { mean: entry.mean_seconds, sd: entry.standard_deviation_seconds });
  }
  const rows: SlowStep[] = [];
  for (const [caseId, entries] of Object.entries(result.deviations)) {
    const seen = new Set<string>();
    for (const entry of entries) {
      // The monitor reports a pair once per earlier occurrence; one line per distinct flag reads better.
      const key = `${entry.source}\u0000${entry.target}\u0000${entry.elapsed_seconds}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const profile = usual.get(entry.source + "\u0000" + entry.target);
      rows.push({ caseId, from: entry.source, to: entry.target, took: entry.elapsed_seconds, usual: profile?.mean ?? null, spread: profile?.sd ?? null, distance: entry.standard_deviation_distance, faster: !!profile && entry.elapsed_seconds < profile.mean });
    }
  }
  return rows.sort((a, b) => b.distance - a.distance || a.caseId.localeCompare(b.caseId));
}

export interface OrderBreak { caseId: string; events: number; deviations: number; fitsSoFar: boolean; endsWell: boolean | null; first: string; last: string; }

/** Cases the footprint monitor flagged, those that broke the order first. */
export function orderBreaks(result: StreamingResult): { cases: number; broken: OrderBreak[] } {
  if (result.family !== "STREAMING_FOOTPRINTS") return { cases: 0, broken: [] };
  const prefix = result.prefix && result.prefix.family === "STREAMING_FOOTPRINTS" ? result.prefix : result;
  const ended = new Map((result.terminated_cases ?? []).map((item) => [item.case_id, item.is_fit]));
  const rows: OrderBreak[] = prefix.cases.map((item) => ({ caseId: item.case_id, events: item.events, deviations: item.deviations, fitsSoFar: item.is_fit, endsWell: ended.has(item.case_id) ? ended.get(item.case_id)! : null, first: item.first_activity, last: item.last_activity }));
  const broken = rows.filter((row) => row.deviations > 0 || !row.fitsSoFar || row.endsWell === false);
  return { cases: rows.length, broken: broken.sort((a, b) => b.deviations - a.deviations || a.caseId.localeCompare(b.caseId)) };
}

/** Cases token replay found unfit (missing or remaining tokens). */
export function unfitCases(result: StreamingResult): { cases: number; unfit: { caseId: string; missing: number; remaining: number }[] } {
  if (result.family !== "STREAMING_TBR") return { cases: 0, unfit: [] };
  const terminated = result.terminated_cases ?? [];
  if (terminated.length) return { cases: terminated.length, unfit: terminated.filter((item) => !item.is_fit).map((item) => ({ caseId: item.case_id, missing: Number(item.missing ?? 0), remaining: Number(item.remaining ?? 0) })) };
  const cases = Object.entries(result.cases);
  return { cases: cases.length, unfit: cases.filter(([, item]) => !item.is_fit).map(([caseId, item]) => ({ caseId, missing: Number(item.missing), remaining: Number(item.remaining) })) };
}
