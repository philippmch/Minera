// Plain-language summaries of an OCEL comparison or simulation, shown above
// the full result tables of the "Compare & simulate" tab.
import { RELATION_WORDS } from "./components/OcelGraphModel";
import type { OcelConformanceResult, OcelPlayoutResult } from "./types";

export interface ComparisonGroup { label: string; items: string[] }
export interface ComparisonSummary {
  fitness: number | null;
  /** In the other (reference) log, not in this one ("missing_*"). */
  onlyOther: ComparisonGroup[];
  /** In this log, not in the other one ("additional_*"). */
  onlyHere: ComparisonGroup[];
}

const text = (value: unknown): string => typeof value === "string" ? value : JSON.stringify(value);

function item(kind: string, variant: string, value: unknown): string {
  if (!Array.isArray(value)) return text(value);
  if (kind === "flows" && value.length === 2) return `${text(value[0])} → ${text(value[1])}`;
  if (kind === "edges" && variant === "otg" && value.length === 3) {
    const relation = text(value[1]);
    return `${text(value[0])} ${RELATION_WORDS[relation] ?? relation} ${text(value[2])}`;
  }
  if (kind === "edges" && value.length === 2) return `${text(value[0])} with ${text(value[1])}`;
  return value.map(text).join(" · ");
}

const GROUPS: Array<[string, string, (variant: string) => string]> = [
  ["activities", "activities", () => "Activities"],
  ["object_types", "types", () => "Object types"],
  ["flows", "flows", () => "Flows between activities"],
  ["edges", "edges", (variant) => variant === "otg" ? "Relations between object types" : "Activities involving an object type"],
];

export function comparisonSummary(run: OcelConformanceResult): ComparisonSummary {
  const result = run.result ?? {};
  const fitness = Number(result.fitness);
  const groups = (prefix: "missing" | "additional") => {
    const out: ComparisonGroup[] = [];
    for (const [suffix, kind, label] of GROUPS) {
      const list = result[`${prefix}_${suffix}`];
      if (!Array.isArray(list) || list.length === 0) continue;
      out.push({ label: label(run.variant), items: list.map((value) => item(kind, run.variant, value)) });
    }
    return out;
  };
  return {
    fitness: Number.isFinite(fitness) ? fitness : null,
    onlyOther: groups("missing"),
    onlyHere: groups("additional"),
  };
}

export function playoutCounts(result: OcelPlayoutResult): { events: number; objects: number } {
  const log = (result as { log?: Record<string, unknown> }).log ?? {};
  const count = (key: string) => {
    const value = log[key];
    return Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : 0;
  };
  return { events: count("ocel:events"), objects: count("ocel:objects") };
}

/** "a, b and 3 more" for a short line; the full list stays in the tables below. */
export function shortList(items: readonly string[], shown = 6): string {
  if (items.length <= shown) return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items.join("");
  return `${items.slice(0, shown).join(", ")} and ${items.length - shown} more`;
}

/** What to know about the runs of a simulated log: that they are only the first ones, or drawn at random. */
export function playoutNote({ partial_sequences: first, sampled_runs: drawn, times_from_log: paced }: Pick<OcelPlayoutResult, "partial_sequences" | "sampled_runs" | "times_from_log">): string {
  if (first) return ` The model allows more runs than could be listed; ${first === 1 ? "this is the first one" : `these are the first ${first.toLocaleString("en-US")}`}.`;
  if (!drawn) return "";
  const runs = drawn === 1 ? "one run" : `${drawn.toLocaleString("en-US")} runs`;
  const how = "each kind of object follows its own part of the model, and objects take a step together where their steps meet.";
  if (paced) return ` It holds ${runs} drawn at random: ${how} The number of objects in an event and the time between steps are drawn from this log.`;
  return ` No run through the whole model was found, so ${drawn === 1 ? "this is" : "these are"} ${runs} drawn at random: ${how}`;
}
