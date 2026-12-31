// Round QI: how much of a log its model is to hold.
import { numberFormat, type MineraExport, type VariantStat } from "./types";

/** How much of a log a model holds: all of it, or the paths that at least `least` cases take. */
export interface ModelPaths { label: string; title: string; least: number; variants: VariantStat[]; }

const SHARES = [["Main paths", 0.8], ["Most common", 0.5]] as const;
/** Below this share of the cases, the paths that more than one case takes say little of the log. */
const WORTH = 0.1;

/** The ways to say how much of a log its model is to hold: every path, and where that is less, the most frequent ones that four in five and half of the cases take. */
export function modelPaths(data: Pick<MineraExport, "variants" | "trace_count">): ModelPaths[] {
  const own = [...data.variants ?? []].sort((a, b) => b.count - a.count), cases = own.reduce((sum, { count }) => sum + count, 0);
  // Only what is known of every case can be left out of it.
  if (!cases || cases !== data.trace_count) return [];
  const all: ModelPaths[] = [{ label: "Every path", title: "The model allows whatever any case did", least: 1, variants: own }];
  for (const [label, share] of SHARES) {
    let kept = 0, held = 0;
    // Paths as frequent as the last one belong with it; one that a single case took is no common path.
    while (kept < own.length && own[kept].count > 1 && (held < share * cases || own[kept].count === own[kept - 1].count)) held += own[kept++].count;
    if (held < WORTH * cases || kept === all[all.length - 1].variants.length) continue;
    const least = own[kept - 1].count;
    all.push({ label, least, variants: own.slice(0, kept), title: `Only the ${kept === 1 ? "path" : `${numberFormat.format(kept)} paths`} that at least ${numberFormat.format(least)} cases took` });
  }
  return all.length > 1 ? all : [];
}

/** Round RU: with more paths than this, held by less than `USUAL` of the cases, nothing is usual in a log. */
const MOST_USUAL = 100, USUAL = 0.5;
/** The paths that the cases of a log can be held against as its usual way; null where it has none: 34,015 different visits of a web site for 60,000 visitors, of which 2,070 happened twice, are no way that somebody left. */
export function usualPaths(data: Pick<MineraExport, "variants" | "trace_count">): ModelPaths | null {
  const main = modelPaths(data).find(({ label }) => label === SHARES[0][0]) ?? null;
  return main && main.variants.length > MOST_USUAL && main.variants.reduce((sum, { count }) => sum + count, 0) < USUAL * data.trace_count ? null : main;
}

/** Whether every path of a log is known, they are many, and none of them is usual. */
export const noUsualWay = (data: Pick<MineraExport, "variants" | "trace_count">): boolean => (data.variants?.length ?? 0) > MOST_USUAL && !usualPaths(data) && data.variants.reduce((sum, { count }) => sum + count, 0) === data.trace_count;

/** Forks from which on a model of every path is no picture to begin with. */
const THICKET = 12;
/** Round QK: the paths a model opens on, of those offered: the ones chosen before, or the main ones where every path makes more than a few forks (round QN: the main steps, where hardly a path is common); null: every path. */
export function openingPaths(offered: readonly ModelPaths[], forks: number, chosen: string | null): ModelPaths | null {
  const own = offered.filter(({ least }) => least !== 1);
  return own.find(({ label }) => label === chosen) ?? (chosen === null && forks >= THICKET ? own.find(({ least }) => !least) ?? own.find(({ label }) => label === SHARES[0][0]) ?? null : null);
}
