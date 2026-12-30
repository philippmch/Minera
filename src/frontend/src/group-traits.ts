// Round QL: what sets a group of similar cases apart, each thing once, and a name for the group.
//
// Clustering showed "Group 1", "Group 2", "Group 3", each with up to eight shares. Of the help desk's tickets the second one said
// that they wait: "Wait", "Take in charge ticket → Wait", "Wait → Resolve ticket" and "Wait → Take in charge ticket" were four lines of
// one thing, "service_type “Value 2”" stood under the rarer ones where "service_type “Value 1”" stood under the more common ones, and
// which group was which had to be worked out from all of it.
import { clusterFeatureLabel } from "./cluster-overview";
import type { ProfileClusteringResult } from "./types";

type Feature = { kind: "step"; step: string } | { kind: "pair"; from: string; to: string } | { kind: "one" } | { kind: "value"; key: string };

/** One way the cases of a group differ from all others: the share of them it holds for, here and there. */
export interface GroupTrait { label: string; here: number; elsewhere: number; feature: Feature; /** Further steps that go with it. */ also: string[]; /** The share of each group it holds for. */ of: readonly number[]; }
export interface GroupTraits { /** "with “Wait”"; null where nothing sets the group apart. */ name: string | null; traits: GroupTrait[]; }

/** Of a hundred cases, how many more or fewer than elsewhere a trait must hold for. */
const LEAST = 0.15;
/** A name of two traits is a better one where more than this share of the other cases has the first as well. */
const COMMON = 0.25;
/** Below this share of its cases a group is "mostly" what its name says. */
const NEARLY_ALL = 0.9;
/** Beside a trait that holds for nearly all here and nobody elsewhere, one of a few cases more is noise. */
const BESIDE = 0.35;
/** A step or a value says more than two steps in a row that hold for a few more cases, what the cases have more than what they lack, and that they have one step only more than any step they lack. */
const PLAINER = 0.1, ONE_STEP = 0.25;

function featureOf(name: string, activityKey: string): Feature | null {
  const activity = `event:${activityKey}@`, succession = `succession:${activityKey}@`;
  if (name.startsWith(activity)) return { kind: "step", step: name.slice(activity.length) };
  if (name.startsWith(succession)) {
    const pair = name.slice(succession.length), split = pair.indexOf("#");
    return pair === "UNDEFINED" ? { kind: "one" } : split < 0 ? null : { kind: "pair", from: pair.slice(0, split), to: pair.slice(split + 1) };
  }
  const at = name.indexOf("@");
  return at < 0 ? null : { kind: "value", key: name.slice(name.indexOf(":") + 1, at) };
}

const gapOf = ({ here, elsewhere }: Pick<GroupTrait, "here" | "elsewhere">) => here - elsewhere;
const weight = (trait: GroupTrait) => { const gap = gapOf(trait), { kind } = trait.feature; return Math.abs(gap) + (kind === "pair" ? 0 : PLAINER) + (gap > 0 ? kind === "one" ? ONE_STEP : kind === "value" ? PLAINER : 0 : 0); };

/** Whether `kept` says it already. */
function saidBy(trait: GroupTrait, kept: GroupTrait): boolean {
  const own = trait.feature, other = kept.feature, sameWay = gapOf(trait) > 0 === gapOf(kept) > 0;
  if (own.kind === "value") return other.kind === "value" && other.key === own.key;
  // Whoever has one step only has none of the others.
  if (other.kind === "one") return gapOf(kept) > 0 && gapOf(trait) < 0;
  if (own.kind !== "pair") return false;
  if (other.kind === "step") return sameWay && (own.from === other.step || own.to === other.step || kept.also.includes(own.from) || kept.also.includes(own.to));
  // What comes after a step, or before it, is told once.
  return other.kind === "pair" && (own.from === other.from || own.to === other.to);
}

/** What sets each group apart from all other cases, the strongest first, and its name. */
export function groupTraits(result: ProfileClusteringResult & { centroids: number[][] }, activityKey = "concept:name", limit = 5): GroupTraits[] {
  const sizes = result.clusters.map(({ length }) => length), total = sizes.reduce((sum, size) => sum + size, 0);
  const features = result.feature_names.flatMap((name, at) => {
    const label = clusterFeatureLabel(name, activityKey), feature = label === null ? null : featureOf(name, activityKey);
    return label === null || !feature ? [] : [{ at, label, feature, all: result.centroids.reduce((sum, row, group) => sum + (row[at] ?? 0) * sizes[group], 0) }];
  });
  const steps = new Set(features.flatMap(({ feature }) => feature.kind === "step" ? [feature.step] : []));
  const groups = sizes.map((size, group) => {
    const others = total - size, found: GroupTrait[] = [];
    if (!size || !others) return [];
    for (const { at, label, feature, all } of features) {
      const here = result.centroids[group]?.[at] ?? 0, elsewhere = (all - here * size) / others;
      if (!Number.isFinite(here + elsewhere) || here < -1e-9 || here > 1 + 1e-9 || Math.abs(here - elsewhere) < LEAST) continue;
      // A table keeps its column of steps as one like any other.
      if (feature.kind === "value" && steps.has(label.slice(label.indexOf("“") + 1, -1))) continue;
      found.push({ label: feature.kind === "step" ? `“${label}”` : feature.kind === "pair" ? `“${feature.from}”, then “${feature.to}”` : feature.kind === "one" ? "Only one step" : label, here: within(here), elsewhere: within(elsewhere), feature, also: [], of: result.centroids.map((row) => row[at] ?? 0) });
    }
    const kept: GroupTrait[] = [];
    for (const trait of found.sort((x, y) => weight(y) - weight(x) || (x.label < y.label ? -1 : 1))) {
      if (kept.some((other) => saidBy(trait, other))) continue;
      const own = trait.feature, twin = own.kind === "step" ? kept.find((other) => other.feature.kind === "step" && Math.abs(other.here - trait.here) < 0.02 && Math.abs(other.elsewhere - trait.elsewhere) < 0.02) : undefined;
      if (twin && own.kind === "step") twin.also.push(own.step); else kept.push(trait);
    }
    return kept.filter((trait) => Math.abs(gapOf(trait)) >= BESIDE * Math.abs(gapOf(kept[0]))).slice(0, limit);
  });
  const names = groups.map((traits, group) => nameOf(traits, group));
  return groups.map((traits, group) => ({ traits, name: names[group] !== null && names.some((name, other) => other !== group && name === names[group]) ? nameOf(traits, group, true) : names[group] }));
}
const within = (share: number) => Math.min(1, Math.max(0, share));

/** The trait as what the cases of the group are like. */
function phrase(trait: GroupTrait): string {
  const more = gapOf(trait) > 0, own = trait.feature;
  switch (own.kind) {
    case "one": return more ? "only one step" : "more than one step";
    case "step": return `${more ? "with" : "without"} “${own.step}”`;
    case "pair": return more ? trait.label : `“${own.from}” not followed by “${own.to}”`;
    case "value": return more ? trait.label : trait.label.replace(/ (“[^]*)$/u, " other than $1");
  }
}

/** Whether most of the cases of `group` are as the trait says of its own. */
const holdsIn = (trait: GroupTrait, group: number, least = 0.5) => (gapOf(trait) > 0 ? trait.of[group] : 1 - trait.of[group]) >= least;

function nameOf(traits: readonly GroupTrait[], group: number, longer = false): string | null {
  const [first] = traits;
  if (!first) return null;
  // Of the loans, the ones that were cancelled had "A_FINALIZED", and so had the ones that were paid out.
  const alike = first.of.flatMap((_, other) => other !== group && holdsIn(first, other) ? [other] : []), alsoElsewhere = gapOf(first) > 0 ? first.elsewhere : 1 - first.elsewhere;
  const further = traits.slice(1).filter((trait) => holdsIn(trait, group) && (longer || Math.abs(gapOf(trait)) >= COMMON));
  const second = alike.length ? further.find((trait) => alike.every((other) => !holdsIn(trait, other))) ?? (alsoElsewhere > COMMON ? further[0] : undefined) : longer || alsoElsewhere > COMMON ? further[0] : undefined;
  const told = second ? [first, second] : [first], words = told.map(phrase), both = words.length > 1 ? ["with", "without"].find((word) => words.every((own) => own.startsWith(`${word} `))) : undefined;
  return `${told.some((trait) => !holdsIn(trait, group, NEARLY_ALL)) ? "mostly " : ""}${both ? `${words[0]} ${both === "with" ? "and" : "or"} ${words[1].slice(both.length + 1)}` : words.join(", ")}`;
}

/** Whether steps, or which one follows which, set any of the groups apart; else only what the columns say does. */
export const byTheirSteps = (groups: readonly GroupTraits[]): boolean => groups.some(({ traits }) => traits.some(({ feature }) => feature.kind !== "value"));
