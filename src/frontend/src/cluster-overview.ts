// Plain-language reading of a case-profile clustering: what each group of
// similar cases has in common and how it differs from the rest of the log.
import type { ProfileClusteringResult, Trace, MineraExport } from "./types";

/** One way a group differs from the other cases. */
export interface ClusterTrait {
  /** Readable feature: an activity, "A → B", or "resource is Anne". */
  label: string;
  /** Share of this group's cases with the feature, 0..1. */
  here: number;
  /** Share of all other cases with it, 0..1. */
  elsewhere: number;
}

export interface ClusterSummary {
  index: number;
  size: number;
  share: number;
  /** Features far more common in this group than elsewhere. */
  more: ClusterTrait[];
  /** Features far rarer in this group than elsewhere. */
  less: ClusterTrait[];
}

/**
 * Names a profile feature for people. Activity presence reads as the
 * activity, succession as "A → B", other attributes as "attr is value" and
 * case attributes as "case attr is value". Numeric features (no value part)
 * and missing values ("nan") return null: they do not read as a share.
 */
export function clusterFeatureLabel(name: string, activityKey = "concept:name"): string | null {
  const activity = `event:${activityKey}@`;
  if (name.startsWith(activity)) return name.slice(activity.length);
  const succession = `succession:${activityKey}@`;
  if (name.startsWith(succession)) {
    const pair = name.slice(succession.length);
    // pm4py's marker for a case without any directly-follows pair.
    if (pair === "UNDEFINED") return "Only one step in the case";
    const split = pair.indexOf("#");
    return split < 0 ? pair : `${pair.slice(0, split)} → ${pair.slice(split + 1)}`;
  }
  for (const [prefix, lead] of [["event:", ""], ["trace:", "case "]] as const) {
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length), at = rest.indexOf("@");
    if (at <= 0) return null;
    const value = rest.slice(at + 1);
    if (value === "nan" || value === "") return null;
    return `${lead}${rest.slice(0, at)} is ${value}`;
  }
  return null;
}

/**
 * Summarises each cluster by the presence features that set it apart from
 * the other cases (a gap of at least `minimumGap`), strongest first.
 */
export function summarizeClusters(result: ProfileClusteringResult & { centroids: number[][] }, activityKey = "concept:name", limit = 4, minimumGap = 0.15): ClusterSummary[] {
  const sizes = result.clusters.map(c => c.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  const labels = result.feature_names.map(name => clusterFeatureLabel(name, activityKey));
  const overall = result.feature_names.map((_, j) =>
    total ? result.centroids.reduce((sum, row, k) => sum + (row[j] ?? 0) * (sizes[k] ?? 0), 0) / total : 0);
  return result.clusters.map((members, k) => {
    const size = members.length, others = total - size;
    const traits: (ClusterTrait & { gap: number })[] = [];
    labels.forEach((label, j) => {
      if (label === null) return;
      const here = result.centroids[k]?.[j] ?? 0;
      const elsewhere = others > 0 ? (overall[j] * total - here * size) / others : here;
      if (!Number.isFinite(here) || !Number.isFinite(elsewhere) || here < -1e-9 || here > 1 + 1e-9) return;
      traits.push({ label, here: clamp(here), elsewhere: clamp(elsewhere), gap: here - elsewhere });
    });
    const pick = (sign: 1 | -1) => traits.filter(t => sign * t.gap >= minimumGap)
      .sort((a, b) => sign * (b.gap - a.gap) || a.label.localeCompare(b.label)).slice(0, limit)
      .map(({ label, here, elsewhere }) => ({ label, here, elsewhere }));
    return { index: k, size, share: total ? size / total : 0, more: pick(1), less: pick(-1) };
  });
}

function clamp(value: number): number { return Math.min(1, Math.max(0, value)); }

/** The most common activity sequence among a cluster's cases, with its count. */
export function commonPath(data: MineraExport, traces: readonly Trace[], caseIds: readonly string[]): { path: string; count: number } | null {
  if (!traces.length || !caseIds.length) return null;
  const wanted = new Set(caseIds);
  const counts = new Map<string, number>();
  for (const trace of traces) {
    if (!wanted.has(trace.case_id)) continue;
    const path = trace.events.map(e => data.activities[e.activity]?.name ?? "?").join(" → ");
    counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  let best: { path: string; count: number } | null = null;
  for (const [path, count] of counts) if (!best || count > best.count) best = { path, count };
  return best;
}

/** A suggested number of groups: three, or fewer for a tiny log. */
export function suggestedClusterCount(cases: number): number {
  return Math.max(1, Math.min(3, cases));
}

/** True for the scikit-learn refusal of missing numeric values. */
export function isMissingNumberError(message: string): boolean {
  return /NaN or infinity/i.test(message);
}
