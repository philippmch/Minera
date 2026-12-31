// The app's statistics as tables to copy or save (round LM-C13): the same
// figures the panels show, every row of them, with durations in hours and
// shares as fractions (sheet-export.ts writes them as percentages).
import { stepShareHeader } from "./waiting-steps";
import type { TargetColumn } from "./case-target";
import type { ResourceWork } from "./resource-work";
import { endsText, type OwnerEnds } from "./owner-cases";
import type { ResourceWaits } from "./resource-waits";
import type { DurationStats, MineraExport, Trace } from "./types";
import { cumulativeCoverage } from "./variant-insights";
import { eventInstants } from "./log-clock";
import { hours, wallClockMs, type SheetCell, type SheetTable } from "./sheet-export";
import { inChunks, wholly, type Slices } from "./slices";
import type { CaseDuration, WaitingStep } from "./timing-overview";
import type { StartSource, StepDuration } from "./step-durations";
import { caseSpan, eventTimes } from "./attribute-breakdown";
import { edgeKey } from "./layout";
import { pathDifference } from "./path-difference";
import { amountCell } from "./amount-text";
import type { OncePaths } from "./step-runs";
import { tiedHeader, type TiedColumn } from "./case-worth";

/** Round RY: paths told how they differ from the most common one, in a workbook that may list a hundred thousand. */
const DIFFERENCES = 2_000;
const name = (data: MineraExport, id: number) => data.activities[id]?.name ?? "?";

/** Every activity, most frequent first, as the Activities panel lists them. */
export function activityTable(data: MineraExport): SheetTable {
  const sorted = [...data.activities].sort((a, b) => b.count - a.count);
  const rework = sorted.some((activity) => activity.rework_cases !== undefined);
  const service = new Map((data.performance?.activities ?? []).map(({ activity, stats }) => [name(data, activity), stats]));
  return {
    name: "Activities",
    columns: [
      { header: "Activity" }, { header: "Events", kind: "count" }, { header: "Share of events", kind: "percent" },
      { header: "Cases starting with it", kind: "count" }, { header: "Cases ending with it", kind: "count" },
      ...(rework ? [{ header: "Cases repeating it", kind: "count" as const }] : []),
      ...(service.size ? [{ header: "Median service time (hours)", kind: "hours" as const, worked: true as const }, { header: "Mean service time (hours)", kind: "hours" as const, worked: true as const }] : []),
    ],
    rows: sorted.map((activity) => [
      activity.name, activity.count, data.event_count > 0 ? activity.count / data.event_count : null,
      activity.start_count, activity.end_count,
      ...(rework ? [activity.rework_cases ?? 0] : []),
      ...(service.size ? [hours(service.get(activity.name)?.median), hours(service.get(activity.name)?.mean)] : []),
    ]),
  };
}

/**
 * Every path of the map (one step directly followed by another), most
 * frequent first, with its wait; `working` adds the waits in working hours
 * when the map counts them.
 */
/** Round LM-C41: `unit` names how the case-measured waits count ("working hours", or to the next step's start). */
export function pathTable(data: MineraExport, working?: ReadonlyMap<string, DurationStats> | null, unit = "working hours"): SheetTable {
  const waits = new Map((data.performance?.edges ?? []).map((edge) => [`${edge.source}->${edge.target}`, edge.stats]));
  const timed = waits.size > 0;
  const workingTimed = !!working && working.size > 0;
  const edges = [...data.edges].sort((a, b) => b.count - a.count);
  return {
    name: "Paths",
    columns: [
      { header: "From" }, { header: "To" }, { header: "Times", kind: "count" },
      ...(timed ? [{ header: "Median wait (hours)", kind: "hours" as const }, { header: "Mean wait (hours)", kind: "hours" as const }, { header: "Longest wait (hours)", kind: "hours" as const }] : []),
      ...(workingTimed ? [{ header: `Median wait (${unit})`, kind: "hours" as const }, { header: `Mean wait (${unit})`, kind: "hours" as const }] : []),
    ],
    rows: edges.map((edge) => {
      const stats = waits.get(`${edge.source}->${edge.target}`);
      const counted = stats && stats.count > 0 ? stats : undefined;
      const work = working?.get(edgeKey(edge.source, edge.target));
      return [
        name(data, edge.source), name(data, edge.target), edge.count,
        ...(timed ? [hours(counted?.median), hours(counted?.mean), hours(counted?.max)] : []),
        ...(workingTimed ? [hours(work && work.count > 0 ? work.median : null), hours(work && work.count > 0 ? work.mean : null)] : []),
      ];
    }),
  };
}

/** Round LM-C215: the paths there are if every round of steps counts once, with how many of the variants each stands for. */
export function oncePathTable(data: MineraExport, { groups }: OncePaths): SheetTable {
  let covered = 0;
  return {
    name: "Rounds once",
    columns: [{ header: "Path", kind: "count" }, { header: "Cases", kind: "count" }, { header: "Share of cases", kind: "percent" }, { header: "Cumulative share", kind: "percent" }, { header: "Variants", kind: "count" }, { header: "Steps, each round once" }],
    rows: groups.map(({ activities, count, members }, index) => [index + 1, count, data.trace_count > 0 ? count / data.trace_count : null, data.trace_count > 0 ? (covered += count) / data.trace_count : null, members.length, activities.map((id) => name(data, id)).join(" → ")]),
  };
}

/**
 * Every variant, most frequent first, with its share, the running share and its case durations. Round LM-C42:
 * `startDurations` (see startVariantDurations) measures each variant's cases from their first step's start.
 */
export function variantTable(data: MineraExport, startDurations?: readonly (DurationStats | null)[] | null): SheetTable {
  const coverage = cumulativeCoverage(data.variants, data.trace_count);
  const durationOf = (variant: MineraExport["variants"][number], index: number) => {
    const duration = startDurations?.[index] ?? variant.duration;
    return duration && duration.count > 0 ? duration : undefined;
  };
  const timed = data.variants.some((variant, index) => durationOf(variant, index) !== undefined);
  const unit = startDurations ? "hours, from the first step's start" : "hours";
  // Round RY: of the paths somebody may read, by the numbers of the first column.
  const differs = data.variants.slice(0, DIFFERENCES).map((_, index) => pathDifference(data.variants, index, (id) => name(data, id), (at) => String(at + 1))?.words);
  return {
    name: "Variants",
    columns: [
      { header: "Variant", kind: "count" }, { header: "Cases", kind: "count" }, { header: "Share of cases", kind: "percent" },
      { header: "Cumulative share", kind: "percent" }, { header: "Steps", kind: "count" },
      ...(timed ? [{ header: `Median duration (${unit})`, kind: "hours" as const }, { header: `Mean duration (${unit})`, kind: "hours" as const }] : []),
      ...(differs.some(Boolean) ? [{ header: "How it differs" }] : []), { header: "Path" },
    ],
    rows: data.variants.map((variant, index) => {
      const duration = durationOf(variant, index);
      return [
        index + 1, variant.count, data.trace_count > 0 ? variant.count / data.trace_count : null, coverage[index] ?? null,
        variant.activities.length,
        ...(timed ? [hours(duration?.median), hours(duration?.mean)] : []),
        ...(differs.some(Boolean) ? [differs[index] ?? null] : []), variant.activities.map((id) => name(data, id)).join(" → "),
      ];
    }),
  };
}

/** Every resource, busiest first. */
export function resourceTable(data: MineraExport, work?: ReadonlyMap<string, ResourceWork> | null, waits?: ResourceWaits | null, ends?: ReadonlyMap<string, OwnerEnds> | null): SheetTable {
  const network = data.resources;
  const total = network?.resources.reduce((sum, resource) => sum + resource.event_count, 0) ?? 0;
  const sorted = [...(network?.resources ?? [])].sort((a, b) => b.event_count - a.event_count);
  if (work) {
    // Round LM-C51: with the cases read, each resource's cases, their typical time and its main steps.
    return {
      name: "Resources",
      columns: [{ header: "Resource" }, { header: "Events", kind: "count" }, { header: "Share of events", kind: "percent" }, { header: "Cases", kind: "count" },
        { header: "Typical case time (hours)", kind: "hours" }, { header: "The other cases' typical time, where notably different (hours)", kind: "hours" },
        // Round LM-C114: whom the cases wait for.
        ...(waits ? [{ header: "Share of the cases' time waiting for them", kind: "percent" as const }, { header: "Typical wait for them (hours)", kind: "hours" as const }] : []),
        // Round LM-C174: and how long they work on them, where the log knows when steps start.
        ...(waits?.worked ? [{ header: "Share of the cases' time they work on them", kind: "percent" as const }, { header: "Typical work each time (hours)", kind: "hours" as const, worked: true as const }] : []),
        // Round LM-C169: how each one's cases end, where one person has each case.
        ...(ends ? [{ header: "How their cases end" }] : []), { header: "Main steps" }],
      rows: sorted.map((resource) => {
        const row = work.get(resource.name), wait = waits?.of.get(resource.name.trim().toLowerCase());
        return [resource.name, resource.event_count, total > 0 ? resource.event_count / total : null, row?.cases ?? null,
          row?.caseTime == null ? null : row.caseTime / 3600, row?.versus ? row.versus.othersMedian / 3600 : null,
          ...(waits ? [wait?.sum ? wait.sum / waits.total : null, wait?.sum ? hours(wait.typical) : null] : []),
          ...(waits?.worked ? [wait?.work ? wait.work.sum / waits.total : null, wait?.work ? hours(wait.work.typical) : null] : []),
          ...(ends ? [ends.has(resource.name) ? endsText(ends.get(resource.name)!, data.activities.map(({ name }) => name), Infinity) : null] : []),
          row?.steps.map((step) => `${step.name} (${step.events})`).join(", ") ?? null];
      }),
    };
  }
  return {
    name: "Resources",
    columns: [{ header: "Resource" }, { header: "Events", kind: "count" }, { header: "Share of events", kind: "percent" }],
    rows: sorted.map((resource) => [resource.name, resource.event_count, total > 0 ? resource.event_count / total : null]),
  };
}

/** Every handover of work, most frequent first; work passed to oneself only when `withSelf`. */
export function handoverTable(data: MineraExport, withSelf: boolean): SheetTable {
  const network = data.resources;
  const rows = (network?.handovers ?? [])
    .filter((handover) => withSelf || handover.source !== handover.target)
    .map((handover) => ({ from: network!.resources[handover.source]?.name ?? "?", to: network!.resources[handover.target]?.name ?? "?", count: handover.count }))
    .sort((a, b) => b.count - a.count);
  return {
    name: "Handovers",
    columns: [{ header: "From" }, { header: "To" }, { header: "Times", kind: "count" }],
    rows: rows.map((row) => [row.from, row.to, row.count]),
  };
}

/**
 * Each case's first and last time on its own wall clock (epoch ms whose UTC fields are that clock). Round LM-C43: with
 * the steps' starts in a column (`source`), the first time is the first step's start, as the duration counts from it
 * (read on the clock of the case's first event).
 */
function* caseSpanSlices(traces: readonly Trace[], source?: StartSource | null): Slices<Map<string, [number, number]>> {
  const spans = new Map<string, [number, number]>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const trace = traces[index];
    // Round LM-C159: first and last by when they were, not by the clocks of two places ("09:30-05:00" is after "14:00+02:00").
    let first = NaN, last = NaN, firstAt = -1, from = Infinity, to = -Infinity;
    const instants = eventInstants(trace.events);
    trace.events.forEach((event, index) => {
      const wall = wallClockMs(event.timestamp);
      if (wall === null) return;
      const time = Number.isNaN(instants[index]) ? wall : instants[index];
      if (time < from) { from = time; first = wall; firstAt = index; }
      if (time > to) { to = time; last = wall; }
    });
    if (!Number.isFinite(first)) continue;
    if (source?.kind === "column") {
      const started = caseSpan(trace, source), instant = eventTimes(trace)[firstAt];
      if (started && Number.isFinite(instant) && started.first < instant) first += started.first - instant;
    }
    spans.set(trace.case_id, [first, last]);
  } });
  return spans;
}

/**
 * Every case with its duration as the Timing view measures it (in working
 * hours too when it counts them), longest first, with its first and last time.
 */
export function caseDurationTable(traces: readonly Trace[], durations: readonly CaseDuration[], calendar: readonly CaseDuration[] | null,
  /** Round LM-C24: each case's last step and how it ends (`caseEndWords`). */
  ends?: ReadonlyMap<string, { last: string; ends: string }>,
  /** Round LM-C43: the steps' starts, when a column holds them (the first time is then the first step's start). */
  startSource?: StartSource | null,
  /** Round LM-C69: how each case did against each target ("yes", "no", "still running"). */
  targets: readonly TargetColumn[] = []): SheetTable {
  return wholly(caseDurationTableSlices(traces, durations, calendar, ends, startSource, targets));
}

/** Round MM: `caseDurationTable` in slices, for Timing's workbook of a big log. */
export function* caseDurationTableSlices(traces: readonly Trace[], durations: readonly CaseDuration[], calendar: readonly CaseDuration[] | null,
  ends?: ReadonlyMap<string, { last: string; ends: string }>, startSource?: StartSource | null, targets: readonly TargetColumn[] = []): Slices<SheetTable> {
  const spans = yield* caseSpanSlices(traces, startSource);
  const fromStarts = startSource?.kind === "column";
  const calendarSeconds = calendar ? new Map(calendar.map((entry) => [entry.caseId, entry.seconds])) : null;
  yield;
  const sorted = [...durations].sort((a, b) => b.seconds - a.seconds), rows: SheetCell[][] = [];
  yield;
  yield* inChunks(sorted.length, (from, to) => { for (let index = from; index < to; index++) {
    const entry = sorted[index], span = spans.get(entry.caseId), end = ends?.get(entry.caseId);
    rows.push([
      entry.caseId, hours(entry.seconds),
      ...(calendarSeconds ? [hours(calendarSeconds.get(entry.caseId))] : []),
      entry.events, span?.[0] ?? null, span?.[1] ?? null,
      ...(ends ? [end?.last ?? "", end?.ends ?? ""] : []),
      ...targets.map(({ of, kind }) => of.get(entry.caseId) ?? (kind ? null : "")),
    ]);
  } });
  return {
    name: "Cases",
    columns: [
      { header: "Case" },
      { header: calendarSeconds ? "Duration (working hours)" : "Duration (hours)", kind: "hours" },
      ...(calendarSeconds ? [{ header: "Duration (calendar hours)", kind: "hours" as const }] : []),
      { header: "Events", kind: "count" }, { header: fromStarts ? "First step start" : "First event", kind: "date" }, { header: fromStarts ? "Last step end" : "Last event", kind: "date" },
      ...(ends ? [{ header: "Last step" }, { header: "Ends" }] : []),
      ...targets.map(({ header, kind }) => ({ header, ...(kind ? { kind } : {}) })),
    ],
    rows,
  };
}

/** The steps' own durations (start to end), as "How long each step takes" lists them. */
export function stepDurationTable(steps: readonly StepDuration[], working: boolean, why?: SheetWhy): SheetTable {
  const unit = working ? "working hours" : "hours", held = steps.some((step) => step.held);
  return {
    name: "Steps",
    columns: [{ header: "Step" }, { header: "Times", kind: "count" }, { header: `Median (${unit})`, kind: "hours", worked: true }, { header: `Mean (${unit})`, kind: "hours", worked: true }, { header: stepShareHeader(steps), kind: "percent" },
      ...(held ? [{ header: "On hold", kind: "percent" as const }] : []), ...(why ? [{ header: why.rows >= steps.length ? "What it depends on" : `What it depends on (the first ${why.rows} steps)` }] : [])],
    rows: steps.map((step, index) => [step.activity, step.count, hours(step.median), hours(step.mean), step.share, ...(held ? [(step.held ?? 0) / step.total] : []), ...(why ? [index < why.rows ? why.text(index) : null] : [])]),
  };
}

/**
 * Round LM-C30: what the first rows' times depend on, in words (as Timing's
 * Why? says it), for a workbook's step and wait sheets: worked out for the
 * first `rows` only, as each takes a pass over the cases.
 */
export interface SheetWhy { rows: number; text: (index: number) => string; }

/** The waits between steps, as "Where cases wait longest" lists them (every pair, not only the first eight). */
export function waitTable(waits: readonly WaitingStep[], working: boolean, why?: SheetWhy, amount?: TiedColumn): SheetTable {
  const unit = working ? "working hours" : "hours";
  return {
    name: "Waits",
    columns: [{ header: "From" }, { header: "To" }, { header: "Times", kind: "count" }, { header: `Median wait (${unit})`, kind: "hours" }, { header: `Mean wait (${unit})`, kind: "hours" }, { header: "Share of all waiting", kind: "percent" }, ...(amount ? [{ header: tiedHeader(amount.label) }] : []),
      ...(why ? [{ header: why.rows >= waits.length ? "What it depends on" : `What it depends on (the first ${why.rows} waits)` }] : [])],
    rows: waits.map((wait, index) => [wait.from, wait.to, wait.count, hours(wait.median), hours(wait.mean), Number.isNaN(wait.share) ? "customer's answer" : wait.share, ...(amount ? [amountCell(amount.tied.waits.get(`${wait.from}\u0000${wait.to}`) ?? 0)] : []), ...(why ? [index < why.rows ? why.text(index) : null] : [])]),
  };
}
