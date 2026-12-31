// Round RW: a step that comes several times right after itself, counted once.
//
// Read as "Lab", the thirty tests of a ward's log were "Lab" eight times in a row for one blood sample: 200,350 times Lab,
// "33 times on average", and hardly a stay went the way of another one still. Only these steps are counted so. A ward round
// after a ward round is the next day's, and an order opened twice was opened twice: `consecutiveGrouping` takes those away too.
//
// It is said as a condition on the steps that count, which the server knows since LM-C240: a step counts where it is another
// one, or does not follow itself, or not so soon.
import type { CaseCondition } from "./case-conditions";
import type { FilterOptions } from "./api";

/** Steps of a kind that follow each other within this time (seconds) are one: a panel of tests, a round with the medicines. The next morning's is another one. */
export const ONCE_WITHIN = 4 * 3600;
/** The part of a kind's steps that must follow one another so before they are read as one: two consultations in a row are two. */
const HABIT = 0.2;

/** Whether steps of this kind come in batches. */
export const comesInBatches = ({ again = 0, events }: { again?: number; events: number }): boolean => again >= HABIT * events && again > 0;

const lineFor = (steps: readonly string[], within: number): CaseCondition[] => [
  { kind: "first", values: [...steps], not: true },
  { kind: "alike", key: "concept:name", not: true },
  { kind: "gap", moment: { kind: "start" }, against: { kind: "before" }, min: within + 0.001 },
];

/** The steps a line counts once, and within which time; null where it says something else. */
export function onceOf(line: readonly CaseCondition[]): { steps: readonly string[]; within: number } | null {
  if (line.length !== 3) return null;
  const [own, alike, gap] = line;
  if (own.kind !== "first" || !own.not || !own.values?.length) return null;
  if (alike.kind !== "alike" || !alike.not || alike.after || alike.key !== "concept:name") return null;
  if (gap.kind !== "gap" || gap.not || gap.moment?.kind !== "start" || gap.against?.kind !== "before" || gap.min === undefined || gap.max !== undefined) return null;
  return { steps: own.values, within: Math.round(gap.min) };
}

type Lines = FilterOptions["stepConditions"];

/** These steps are counted once too. */
export function countedOnce(lines: Lines, steps: readonly string[]): CaseCondition[][] {
  const all = lines ?? [], at = all.findIndex((line) => onceOf(line)?.within === ONCE_WITHIN);
  if (!steps.length) return [...all];
  if (at < 0) return [...all, lineFor(steps, ONCE_WITHIN)];
  return all.map((line, place) => place === at ? lineFor([...new Set([...onceOf(line)!.steps, ...steps])], ONCE_WITHIN) : line);
}

/** Each of these is counted every time again; undefined where no line is left. */
export function countedEachTime(lines: Lines, steps: readonly string[]): Lines {
  const left = (lines ?? []).flatMap((line) => {
    const once = onceOf(line);
    if (!once) return [line];
    const others = once.steps.filter((step) => !steps.includes(step));
    return others.length === once.steps.length ? [line] : others.length ? [lineFor(others, once.within)] : [];
  });
  return left.length ? left : undefined;
}

/** The steps the filters count once. */
export const stepsCountedOnce = (filters: Pick<FilterOptions, "stepConditions"> | null | undefined): string[] => [...new Set((filters?.stepConditions ?? []).flatMap((line) => onceOf(line)?.steps ?? []))];
