// Round LM-C78: how far apart two groups must be before a difference is told, when many are looked at at once.
//
// Three standard errors hold for one question: a difference that wide is chance once in 370. The Event log asks
// hundreds (every value of every column, at every step), so a log of values drawn at random still had one or two
// findings. The bar now rises with the number of values looked at, so that a list with nothing in it names something
// once in twenty logs, however many columns the log has.

/** Cases on either side of a difference in a log of many; Round LM-C185: and of a small log: of 90 loans those of the 24 from one branch. */
const MANY = 30, A_FEW = 12, PART = 1 / 6;
export const fewestOf = (cases: number): number => Math.max(A_FEW, Math.min(MANY, Math.ceil(cases * PART)));

/**
 * The chance that a list names anything at all where nothing differs. Round QB: one in a hundred, one in twenty before: "In short" is made of some
 * forty such lists, and of 80 made-up logs in which nothing has to do with anything 22 had a line in it that named a vendor, a clerk or a month. (How
 * cases end had this bar since round LM-C286, for differences of a few points: whoever is named there is asked about it.)
 */
const NAMED_BY_CHANCE = 0.01;
/** Round QB: how many events must have been due, as the natural logarithm of the odds that none came, for it to be told as one of `looked` pauses. */
export const dueAmong = (looked: number): number => Math.log(Math.max(1, looked) / NAMED_BY_CHANCE);
/** What one difference has always had to pass. */
const LEAST = 3;

/** The share of a normal distribution further out than `errors` standard errors, on either side (Abramowitz and Stegun 26.2.17). */
function beyond(errors: number): number {
  const t = 1 / (1 + 0.2316419 * errors);
  const tail = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return 2 * tail * Math.exp(-errors * errors / 2) / Math.sqrt(2 * Math.PI);
}

const known = new Map<number, number>();

/** The standard errors a difference must have to be told as one of `looked` looked at: 3 for up to 3, 3.9 for 100, 4.4 for 1,000. */
export function errorsAmong(looked: number): number {
  let errors = known.get(looked);
  if (errors !== undefined) return errors;
  let low = LEAST, high = 8;
  if (looked * beyond(low) <= NAMED_BY_CHANCE) high = low;
  while (high - low > 0.001) { const middle = (low + high) / 2; if (looked * beyond(middle) > NAMED_BY_CHANCE) low = middle; else high = middle; }
  known.set(looked, errors = high);
  return errors;
}

/** The natural logarithm of n!. */
const factorials: number[] = [0];
export function logFactorial(n: number): number {
  for (let at = factorials.length; at <= n && at < 20_000; at++) factorials.push(factorials[at - 1] + Math.log(at));
  return n < factorials.length ? factorials[n] : n * Math.log(n) - n + 0.5 * Math.log(2 * Math.PI * n) + 1 / (12 * n);
}

/**
 * Round LM-C185: whether two shares of few cases lie further apart than luck has it, as surely as `errors` standard errors
 * are of many (Fisher's exact test). Of twelve cases the errors themselves are too rough a measure.
 * Round LM-C316: whole ones. The times a step was done count for less where they are of the same cases, and of "30.04 of 68.1" there are no factorials:
 * it was never beyond luck that 44% of the grocery stores' inspections end with "Fail", 16% of the others'.
 */
export function beyondLuck(heldOf: number, ofHeld: number, restOf: number, ofRest: number, errors = LEAST): boolean {
  const [held, cases, rest, others] = [heldOf, ofHeld, restOf, ofRest].map(Math.round);
  const all = held + rest, ways = (does: number) => logFactorial(cases) - logFactorial(does) - logFactorial(cases - does) + logFactorial(others) - logFactorial(all - does) - logFactorial(others - all + does), every = logFactorial(cases + others) - logFactorial(all) - logFactorial(cases + others - all);
  const more = held * others > rest * cases, end = more ? Math.min(cases, all) : Math.max(0, all - others);
  let luck = 0;
  for (let does = held; more ? does <= end : does >= end; does += more ? 1 : -1) luck += Math.exp(ways(does) - every);
  return 2 * luck <= beyond(errors);
}
