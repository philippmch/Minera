// Round SK: a cause, the step it leads to and what comes of that are told one after the other.
//
// Of a company's order lines those with free text are approved after the order was sent ("35% of the cases with Order type “Free text” do “Order
// sent” before “Order approved”, 2% of the others"), and 43% of those so approved have their invoice sent back, 3% of the others. The first stood
// in "In short", the second in the report alone, and between them that 16% of the free text orders go through "Invoice sent back", 4% of the
// others, which is nothing but the two together. A shop's failed payments stood last, and what comes of them second.
import type { VariantStat } from "./types";

/** What cases come to: a step, or a step before another one. */
export interface Reached { step: number; before?: number }

/** What a line says of cases, where it says what some of them come to. */
export interface Story {
  /** What they come to. */
  leads?: Reached;
  /** The cases it is about are those that came to this. */
  given?: Reached;
  /** Whose cases those are, and the parts of them and of the others that come to it. */
  whose?: { label: string; share: number; beside: number };
}

type Variants = readonly Pick<VariantStat, "activities" | "count">[];
interface Line { story?: Story; at: { kind?: string } | null }

/** Of the cases that came to the one or the other the part that came to both, for the two to be the same. */
const SAME = 0.9;
/** The part of a difference that must come by way of the step between for it to be nothing of its own. */
const ALL_OF_IT = 0.75;
/** More paths than this are not gone through for it. */
const MOST_PATHS = 20_000;
/** Lines that are told besides those "In short" has room for, because they say what comes of one of these. */
const MOST_ADDED = 1;

const comesTo = ({ step, before }: Reached) => ({ activities }: Variants[number]): boolean => {
  const at = activities.indexOf(step);
  return at >= 0 && (before === undefined || activities.indexOf(before) > at);
};

function among(variants: Variants, one: Reached, other: Reached): { both: number; one: number; other: number; all: number } {
  const first = comesTo(one), second = comesTo(other), counted = { both: 0, one: 0, other: 0, all: 0 };
  for (const variant of variants) {
    const a = first(variant), b = second(variant);
    counted.all += variant.count;
    if (a) counted.one += variant.count;
    if (b) counted.other += variant.count;
    if (a && b) counted.both += variant.count;
  }
  return counted;
}

/** Whether these are the same cases: sent before it was approved, and the invoice there before it was approved. */
function sameCases(variants: Variants, one: Reached, other: Reached): boolean {
  if (one.step === other.step && one.before === other.before) return true;
  // A step before another is not merely a step that the same cases have.
  if (one.before === undefined || one.before !== other.before) return false;
  const { both, one: a, other: b } = among(variants, one, other);
  return both > 0 && both >= SAME * Math.max(a, b);
}

/** The lines without those that say of a kind of cases what two others say of it together. */
export function withoutSumOfTwo<T extends Line>(items: readonly T[], variants: Variants): T[] {
  if (variants.length > MOST_PATHS) return [...items];
  return items.filter(({ story: own }) => {
    if (!own?.whose || !own.leads || own.leads.before !== undefined || own.given) return true;
    const { whose, leads } = own;
    return !items.some(({ story: first }) => first?.whose?.label === whose.label && first.leads && !first.given && !(first.leads.step === leads.step && first.leads.before === undefined)
      && items.some(({ story: then }) => then?.given && then.leads?.step === leads.step && sameCases(variants, first.leads!, then.given))
      && byWayOf(variants, first.leads, leads, first.whose) >= ALL_OF_IT * (whose.share - whose.beside) && whose.share > whose.beside);
  });
}

/** How much more often a kind of cases comes to `then` because it comes to `between` more often. */
function byWayOf(variants: Variants, between: Reached, then: Reached, { share, beside }: NonNullable<Story["whose"]>): number {
  const { both, one, other, all } = among(variants, between, then);
  return one > 0 && all > one ? (share - beside) * (both / one - (other - both) / (all - one)) : 0;
}

/** `shown` with what comes of a step right below the line that says whose cases come to it, and so on from there; of `all` one that had no place is added for that. */
export function inStories<T extends Line>(shown: readonly T[], all: readonly T[], variants: Variants): T[] {
  if (variants.length > MOST_PATHS) return [...shown];
  const out: T[] = [], open = new Set(shown), leadsTo = (first: T, then: T): boolean => first !== then && Boolean(first.story?.leads && then.story?.given) && sameCases(variants, first.story!.leads!, then.story!.given!);
  const little = ({ at }: T): boolean => at?.kind === "minor" || at?.kind === "slight";
  let added = 0;
  const put = (line: T): void => {
    if (out.includes(line)) return;
    out.push(line);
    for (const then of all) {
      if (out.includes(then) || !leadsTo(line, then)) continue;
      if (!open.has(then)) { if (added === MOST_ADDED || little(then)) continue; added++; }
      put(then);
    }
  };
  /** Where a story that this line belongs to begins; a line between the two that has no place yet will be added. */
  const first = (line: T, past: readonly T[] = []): T => {
    const before = all.find((own) => !out.includes(own) && !past.includes(own) && leadsTo(own, line) && (open.has(own) || !little(own) && shown.some((lead) => !out.includes(lead) && leadsTo(lead, own))));
    return before ? first(before, [...past, line]) : line;
  };
  for (const line of shown) if (!out.includes(line)) { put(first(line)); put(line); }
  return out;
}
