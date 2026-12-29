// Round LM-C78: how far apart two groups must be before a difference is told, when many are looked at at once.
//
// Three standard errors hold for one question: a difference that wide is chance once in 370. The Event log asks
// hundreds (every value of every column, at every step), so a log of values drawn at random still had one or two
// findings. The bar now rises with the number of values looked at, so that a list with nothing in it names something
// once in twenty logs, however many columns the log has.

/** Cases on either side of a difference in a log of many; Round LM-C185: and of a small log: of 90 loans those of the 24 from one branch. */
const MANY = 30, A_FEW = 12, PART = 1 / 6;
export const fewestOf = (cases: number): number => Math.max(A_FEW, Math.min(MANY, Math.ceil(cases * PART)));

/** The chance that a list names anything at all where nothing differs. */
const NAMED_BY_CHANCE = 0.05;
/** What one difference has always had to pass. */
const LEAST = 3;

/** The share of a normal distribution further out than `errors` standard errors, on either side (Abramowitz and Stegun 26.2.17). */
function beyond(errors: number): number {
  const t = 1 / (1 + 0.2316419 * errors);
  const tail = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return 2 * tail * Math.exp(-errors * errors / 2) / Math.sqrt(2 * Math.PI);
}

/**
 * Round LM-C286: of 120 made-up logs in which nobody's cases end otherwise than the others', seven said so of somebody ("24% of the cases with Clerk
 * “Dea” have Outcome “Bad”, 17% of the others"). Whoever is named there is asked about it, so of a hundred lists only one may name anybody for a few
 * points. Shares that lie `CLEARLY` apart keep the bar they had: 40% of 95 cases against 20% is what a small log has to show for a real difference.
 */
const FEWER_BY_CHANCE = 5, CLEARLY = 0.1;
export const outcomeErrors = (looked: number, gap: number): number => errorsAmong((Math.abs(gap) < CLEARLY ? FEWER_BY_CHANCE : 1) * Math.max(1, looked));

const known = new Map<number, number>();

/** The standard errors a difference must have to be told as one of `looked` looked at: 3 for up to 18, 3.5 for 100, 4.1 for 1,000. */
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
 */
export function beyondLuck(held: number, cases: number, rest: number, others: number, errors = LEAST): boolean {
  const all = held + rest, ways = (does: number) => logFactorial(cases) - logFactorial(does) - logFactorial(cases - does) + logFactorial(others) - logFactorial(all - does) - logFactorial(others - all + does), every = logFactorial(cases + others) - logFactorial(all) - logFactorial(cases + others - all);
  const more = held * others > rest * cases, end = more ? Math.min(cases, all) : Math.max(0, all - others);
  let luck = 0;
  for (let does = held; more ? does <= end : does >= end; does += more ? 1 : -1) luck += Math.exp(ways(does) - every);
  return 2 * luck <= beyond(errors);
}
