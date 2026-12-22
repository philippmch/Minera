// Round LM-C78: how far apart two groups must be before a difference is told, when many are looked at at once.
//
// Three standard errors hold for one question: a difference that wide is chance once in 370. The Event log asks
// hundreds (every value of every column, at every step), so a log of values drawn at random still had one or two
// findings. The bar now rises with the number of values looked at, so that a list with nothing in it names something
// once in twenty logs, however many columns the log has.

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
