// Plain-language reading of a case-profile clustering: what each group of
// similar cases has in common and how it differs from the rest of the log.
import { inChunks, wholly, type Slices } from "./slices";
import type { ProfileClusteringResult, Trace, MineraExport } from "./types";

/** One way a group differs from the other cases. */
export interface ClusterTrait {
  /** Readable feature: an activity, "A → B", or "resource “Anne”". */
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
 * activity, succession as "A → B", other attributes, of a step or of the
 * case, as "attr “value”" (round LM-C177: as the filters and findings name
 * them; "case system is Salesforce" was a third way to say it). Numeric
 * features (no value part) and missing values ("nan") return null: they do not read as a share.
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
  for (const prefix of ["event:", "trace:"]) {
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length), at = rest.indexOf("@");
    if (at <= 0) return null;
    const value = rest.slice(at + 1);
    if (value === "nan" || value === "") return null;
    // Round LM-C175: "resource", as the other views call the column, not "org:resource".
    return `${rest.slice(0, at).replace(/^org:/, "")} “${value}”`;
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
    const shares = (j: number) => {
      const here = result.centroids[k]?.[j] ?? 0;
      return { here, elsewhere: others > 0 ? (overall[j] * total - here * size) / others : here };
    };
    // A CSV keeps its activity column as an attribute too ("activity is X"
    // beside X): the copy says nothing the activity does not.
    const activityShares = new Map<string, { here: number; elsewhere: number }>();
    result.feature_names.forEach((name, j) => { if (name.startsWith(`event:${activityKey}@`)) activityShares.set(name.slice(activityKey.length + 7), shares(j)); });
    labels.forEach((label, j) => {
      if (label === null) return;
      const { here, elsewhere } = shares(j);
      if (!Number.isFinite(here) || !Number.isFinite(elsewhere) || here < -1e-9 || here > 1 + 1e-9) return;
      const name = result.feature_names[j];
      if (name.startsWith("event:") && !name.startsWith(`event:${activityKey}@`)) {
        const same = activityShares.get(name.slice(name.indexOf("@") + 1));
        if (same && Math.abs(same.here - here) < 1e-9 && Math.abs(same.elsewhere - elsewhere) < 1e-9) return;
      }
      traits.push({ label, here: clamp(here), elsewhere: clamp(elsewhere), gap: here - elsewhere });
    });
    const pick = (sign: 1 | -1) => traits.filter(t => sign * t.gap >= minimumGap)
      .sort((a, b) => sign * (b.gap - a.gap) || a.label.localeCompare(b.label))
      // An attribute both the case and its steps carry is one thing.
      .filter(({ label }, at, all) => all.findIndex((other) => other.label === label) === at).slice(0, limit)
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

/**
 * Round MM: `commonPath` of each group at once, in slices: one pass over the cases for all the groups. Worked out in
 * the cards themselves, on every draw, it held a log of 150,000 cases for over a second.
 */
export function* commonPathSlices(data: Pick<MineraExport, "activities">, traces: readonly Trace[], groups: readonly (readonly string[])[]): Slices<({ path: string; count: number } | null)[]> {
  const wanted: ReadonlySet<string>[] = [];
  for (const ids of groups) { wanted.push(new Set(ids)); yield; }
  // A path by its steps' numbers, named once it is known to be the most common.
  const counts = groups.map(() => new Map<string, { count: number; trace: Trace }>());
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const trace = traces[index];
      let path: string | null = null;
      for (let group = 0; group < wanted.length; group++) {
        if (!wanted[group].has(trace.case_id)) continue;
        if (path === null) { path = ""; for (const event of trace.events) path += `${event.activity},`; }
        const seen = counts[group].get(path);
        if (seen) seen.count++; else counts[group].set(path, { count: 1, trace });
      }
    }
  });
  return counts.map((paths) => {
    let best: { count: number; trace: Trace } | null = null;
    for (const entry of paths.values()) if (!best || entry.count > best.count) best = entry;
    return best && { path: best.trace.events.map((event) => data.activities[event.activity]?.name ?? "?").join(" → "), count: best.count };
  });
}

/** A suggested number of groups: three, or fewer for a tiny log. */
export function suggestedClusterCount(cases: number): number {
  return Math.max(1, Math.min(3, cases));
}

/** True for the scikit-learn refusal of missing numeric values. */
export function isMissingNumberError(message: string): boolean {
  return /NaN or infinity/i.test(message);
}

/** A number that differs between a group and the other cases. */
export interface ClusterNumberTrait {
  /** The attribute, e.g. "OfferedAmount". */
  name: string;
  /** "case" for a case attribute; "event" for an event attribute (each case's last value). */
  scope: "case" | "event";
  /** Mean of the group's cases that carry it. */
  here: number;
  /** Mean of the other cases that carry it. */
  elsewhere: number;
}

/** The numeric attribute a profile feature reads ("trace:OfferedAmount"), or null for a presence feature. */
export function numericClusterFeature(name: string): { name: string; scope: "case" | "event" } | null {
  for (const [prefix, scope] of [["trace:", "case"], ["event:", "event"]] as const) {
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length);
    if (!rest || rest.includes("@")) return null;
    return { name: rest, scope };
  }
  return null;
}

function numberOf(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The numeric attributes of a profile clustering whose average in a group
 * differs from the other cases' by at least `minimumEffect` standard
 * deviations (pooled), read from the cases themselves so the numbers are
 * the log's own, whether or not the clustering scaled them. A case
 * attribute is the case's value; an event attribute the case's last value
 * (as the case profiles read it). Larger differences first; empty when the
 * cases are not loaded.
 */
export function numericClusterTraits(featureNames: readonly string[], clusters: readonly (readonly number[])[],
  caseIds: readonly (string | undefined)[], traces: readonly Trace[], limit = 3, minimumEffect = 0.8): ClusterNumberTrait[][] {
  return wholly(numericClusterTraitSlices(featureNames, clusters, caseIds, traces, limit, minimumEffect));
}

/** Round MM: `numericClusterTraits` in slices. */
export function* numericClusterTraitSlices(featureNames: readonly string[], clusters: readonly (readonly number[])[],
  caseIds: readonly (string | undefined)[], traces: readonly Trace[], limit = 3, minimumEffect = 0.8): Slices<ClusterNumberTrait[][]> {
  const empty = clusters.map(() => [] as ClusterNumberTrait[]);
  const features = featureNames.map(numericClusterFeature).filter((f): f is NonNullable<typeof f> => f !== null);
  if (!features.length || !traces.length) return empty;
  const byId = new Map<string, Trace>();
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) if (!byId.has(traces[index].case_id)) byId.set(traces[index].case_id, traces[index]); });
  const found = new Map<string, ClusterNumberTrait & { effect: number }>();
  const result = clusters.map(() => [] as (ClusterNumberTrait & { effect: number })[]);
  for (const feature of features) {
    const valueOf = (trace: Trace): number | null => {
      if (feature.scope === "case") return numberOf(trace.attributes?.[feature.name]);
      for (let i = trace.events.length - 1; i >= 0; --i) {
        const raw = trace.events[i]?.attributes?.[feature.name];
        if (raw !== undefined) return numberOf(raw);
      }
      return null;
    };
    const groups: { n: number; sum: number; squares: number }[] = [];
    for (const members of clusters) {
      const group = { n: 0, sum: 0, squares: 0 };
      yield* inChunks(members.length, (from, to) => {
        for (let at = from; at < to; at++) {
          const id = caseIds[members[at]];
          const trace = id === undefined ? undefined : byId.get(id);
          const value = trace ? valueOf(trace) : null;
          if (value !== null) { group.n++; group.sum += value; group.squares += value * value; }
        }
      });
      groups.push(group);
    }
    const all = groups.reduce((a, g) => ({ n: a.n + g.n, sum: a.sum + g.sum, squares: a.squares + g.squares }), { n: 0, sum: 0, squares: 0 });
    if (all.n < 2) continue;
    const variance = (all.squares - all.sum * all.sum / all.n) / (all.n - 1);
    const spread = Math.sqrt(Math.max(0, variance));
    if (!(spread > 0) || !Number.isFinite(spread)) continue;
    groups.forEach((g, k) => {
      const otherN = all.n - g.n;
      if (g.n === 0 || otherN === 0) return;
      const here = g.sum / g.n, elsewhere = (all.sum - g.sum) / otherN;
      const effect = (here - elsewhere) / spread;
      if (Math.abs(effect) < minimumEffect) return;
      const key = `${k}|${feature.scope}|${feature.name}`;
      if (found.has(key)) return;
      const trait = { name: feature.name, scope: feature.scope, here, elsewhere, effect };
      found.set(key, trait);
      result[k]!.push(trait);
    });
  }
  return result.map(list => list.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || a.name.localeCompare(b.name))
    .slice(0, limit).map(({ name, scope, here, elsewhere }) => ({ name, scope, here, elsewhere })));
}

/** A group's average as people read it: "18,400", "0.73", "1.2 million". */
export function formatClusterNumber(value: number): string {
  const magnitude = Math.abs(value);
  if (magnitude >= 1e6) return `${(value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })} million`;
  if (magnitude >= 100) return Math.round(value).toLocaleString("en-US");
  if (magnitude >= 1) return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return value.toLocaleString("en-US", { maximumSignificantDigits: 2 });
}

/**
 * The attribute columns the backend left out of a profile clustering because they only number the cases (a ticket
 * number column), read from its diagnostics message; pandas' own row and case numbers (@@index, @@case_index) are not
 * named, as the person never saw them.
 */
export function leftOutIdentifiers(message: string): string[] {
  const found = /; identifier columns left out: (.*?)(?:; |$)/.exec(message);
  return found ? found[1].split(", ").filter(name => name && !name.startsWith("@@")) : [];
}

/** How many steps, ways between steps and values of a log that has thousands play no part, as few cases have them (round ON). */
export function leftOutRarer(message: string): number {
  return Number(/; rarer features left out: (\d+)/.exec(message)?.[1] ?? 0);
}

/** Numeric attributes the grouping left out because some cases have no value for them (round LL), each named once. */
export function leftOutGapped(message: string): string[] {
  const found = /; columns with gaps left out: (.*?)(?:; |$)/.exec(message);
  return found ? [...new Set(found[1].split(", ").filter(name => name && !name.startsWith("@@")))] : [];
}
