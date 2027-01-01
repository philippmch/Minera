// Round SE: what several lines of "In short" say of one thing is said once.
//
// “Prior authorization requested” is new since July, one payer's claims are rejected since July, and 40% of the claims for brand drugs with that payer
// are: three of the six lines an Event log opens with, each found by itself and right by itself. The steps are one thing (one-thing.ts), so what the
// others add goes into the line that says since when.
import { causeSentence, type CombinedCause } from "./combined-causes";
import type { NewStep } from "./new-steps";
import type { OneThing } from "./one-thing";
import type { ReportText, SummaryItem } from "./report";
import type { VariantStat } from "./types";

/** Of the cases with the one thing alone, the part at most that come to the step for it to be only the others that do. */
const HARDLY = 0.02;

const written = (text: readonly ReportText[]): string => text.map((run) => typeof run === "string" ? run : run.b).join("");

/** The steps a line names, in the order of `names`. */
const stepsNamed = (line: string, names: readonly string[]): number[] => names.flatMap((name, step) => line.includes(`through “${name}”`) ? [step] : []);

/**
 * The lines with what a new step (`newTold`: the line that tells it) and two things together say of a change added to the line of that change.
 * `isChange`: whether a line tells since when something changed.
 */
export function toldOnce(items: readonly SummaryItem[], { names, thing, combined, newStep, repeat, isChange, duration }: {
  names: readonly string[]; thing: OneThing; combined: readonly CombinedCause[]; newStep: { item: SummaryItem; step: NewStep["step"] } | null; /** The line that says how many do a step more than once. */ repeat?: { item: SummaryItem; step: number }; isChange: (item: SummaryItem) => boolean; duration: (seconds: number) => string;
}, variants: readonly Pick<VariantStat, "activities" | "count">[]): SummaryItem[] {
  const changes = items.filter(isChange).map((item) => ({ item, line: written(item.text), steps: stepsNamed(written(item.text), names) })).filter(({ steps }) => steps.length), gone = new Set<SummaryItem>(), more = new Map<SummaryItem, ReportText[]>();
  const add = (item: SummaryItem, ...text: ReportText[]) => more.set(item, [...more.get(item) ?? [], ...text]);
  for (const { causes, comes, ...rest } of changes.length ? combined : []) {
    if (!comes || comes.again || !comes.alone || causes.length !== 2 || comes.held * comes.others <= comes.othersHeld * comes.cases) continue;
    const sentence = written(causeSentence({ causes, comes, ...rest }, names, duration)), own = items.find((item) => written(item.text) === sentence);
    if (!own) continue;
    for (const side of [0, 1] as const) {
      const cause = causes[side], other = causes[1 - side], alone = comes.alone[side];
      if (cause.kind !== "value" || other.kind !== "value" || gone.has(own) || alone.held > HARDLY * alone.cases) continue;
      const told = changes.find(({ line, steps }) => line.includes(`${cause.key} ${cause.words}`) && steps.some((step) => thing.same(step, comes.step)));
      if (!told) continue;
      gone.add(own);
      add(told.item, " Only those with ", { b: `${other.key} ${other.words}` }, " do.");
    }
  }
  if (newStep) {
    const told = changes.find(({ steps }) => steps.some((step) => step !== newStep.step && thing.same(step, newStep.step)));
    if (told) { gone.add(newStep.item); add(told.item, ` With it came the new step “${names[newStep.step]}”.`); }
  }
  // Claims are submitted twice where they are rejected: for the report alone.
  const aside = repeat?.item.at && !gone.has(repeat.item) && changes.some(({ steps }) => steps.some((step) => step !== repeat.step && sameCases(variants, step, repeat.step))) ? repeat.item : undefined;
  if (aside) return toldAgain(items.map((item) => item === aside ? { ...item, at: { ...item.at!, kind: "minor" as const } } : item));
  return toldAgain(items);

  function toldAgain(lines: readonly SummaryItem[]): SummaryItem[] { return !gone.size ? [...lines] : lines.filter((item) => !gone.has(item)).map((item) => more.has(item) ? { ...item, text: [...item.text, ...more.get(item)!] } : item); }
}

/** Of the cases that do the one or the other, the part at least that does both. */
const ALIKE = 0.9;
/** Whether the cases that come to a step are those that do `again` more than once. */
function sameCases(variants: readonly Pick<VariantStat, "activities" | "count">[], step: number, again: number): boolean {
  let comes = 0, twice = 0, both = 0;
  for (const { activities, count } of variants) {
    const first = activities.indexOf(again), repeats = first >= 0 && activities.includes(again, first + 1), goes = activities.includes(step);
    if (goes) comes += count;
    if (repeats) twice += count;
    if (goes && repeats) both += count;
  }
  return both >= ALIKE * Math.max(comes, twice);
}
