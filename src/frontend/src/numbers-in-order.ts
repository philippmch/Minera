// Round LM-C167: the larger the batch, the longer the milling, in one line.
//
// A column with a few numbers (batches of 10, 25, 50, 100 and 250, stays of 1 to 7 nights) is told value by value: "250:
// 13 hours, the others 1.6", "100: 5.1 hours, the others 1.7", "10: 32 minutes, the others 3.3 hours". They took four of
// the five lines, and nobody saw at a glance that it is one finding. Where the times go up (or down) with the number, the
// value that makes the most of it is told, with the times of the others beside it.
//
// Round LM-C190: and where only the ends of a longer row stand out: orders of 10 windows take 5 hours, those of 120 take 9.8,
// and 20, 40 and 80 lie between, too near the middle to be told by themselves. All of the row is said with the one told first.
const NUMBER = /^[+-]?\d+(?:\.\d+)?$/;
/** Values that stand out by themselves before they are said to be in order: any two are. */
const FEWEST = 3;
/** Two neighbours may be this share of the whole difference the wrong way round. */
const OUT_OF_ORDER = 0.05;

/** What is asked of a finding: which column's it is at which place, and its value as told with its typical time (seconds). */
export interface Placed { place: string; value: string; label: string; from?: number; median: number; }
/** Another number of the column: its words ("10", "35,000 – 49,999"), its typical time, and the finding it would have been, if it is one. */
export interface OtherNumber<T> { label: string; median: number; of?: T; }
/** A number of a column with its typical time, whether that stands out or not. */
export interface InColumn { number: number; label: string; median: number; }
/** Numbers a column has at least for its two ends to tell of all of them, and at most for all to be said. */
const FEWEST_BETWEEN = 4, MOST_SAID = 8;

/** "10" of "“10”", "35,000 – 49,999" of "in 35,000 – 49,999". */
export const bareNumber = (words: string): string => words.trim().replace(/^(?:in|of) /, "").replace(/^“(.*)”$/, "$1");

/** `items` (the first told first), those of one column's numbers at one place as one: the first, with the others by their number. */
export function numbersInOrder<T extends { numbers?: readonly OtherNumber<T>[] }>(items: readonly T[], placed: (item: T) => Placed, columnOf: (item: T) => readonly InColumn[] | null = () => null): T[] {
  type Own = { item: T; at: Placed; number: number };
  const places = new Map<string, Own[]>();
  for (const item of items) {
    const at = placed(item), number = at.from ?? (NUMBER.test(at.value.trim()) ? Number(at.value) : NaN);
    if (Number.isNaN(number)) continue;
    const own = places.get(at.place);
    if (own) own.push({ item, at, number }); else places.set(at.place, [{ item, at, number }]);
  }
  const lead = new Map<T, readonly OtherNumber<T>[]>(), left = new Set<T>();
  for (const own of places.values()) {
    if (own.length < FEWEST) { if (own.length === 2) allOf(...[...own].sort((a, b) => b.at.median - a.at.median) as [Own, Own]); continue; }
    const [first] = own, sorted = [...own].sort((a, b) => a.number - b.number), way = Math.sign(sorted[sorted.length - 1].at.median - sorted[0].at.median);
    const spread = Math.abs(sorted[sorted.length - 1].at.median - sorted[0].at.median);
    if (!way || sorted.some(({ at }, place) => place > 0 && way * (at.median - sorted[place - 1].at.median) < -OUT_OF_ORDER * spread)) continue;
    // Round LM-C199: with all the numbers between them, where these are few and lie in order too: "3.2 days with 2 and 4.5 days with 6" left 3 to 5 out.
    const between = inOrder(first), of = new Map(own.map((other) => [other.number, other]));
    lead.set(first.item, between && own.every(({ number }) => between.some((other) => other.number === number)) ? between.filter(({ number }) => number !== first.number).map(({ number, label, median }) => ({ label, median, ...(of.has(number) ? { of: of.get(number)!.item } : {}) }))
      : sorted.filter((other) => other !== first).map(({ item, at }) => ({ label: at.label, median: at.median, of: item })));
    for (const other of own.slice(1)) left.add(other.item);
  }
  /** The numbers of a finding's column, where they are few and the times go up or down with them. */
  function inOrder(first: Own): InColumn[] | null {
    const column = [...columnOf(first.item) ?? []].sort((a, b) => a.number - b.number);
    if (column.length < FEWEST_BETWEEN || column.length > MOST_SAID) return null;
    const spread = column[column.length - 1].median - column[0].median, way = Math.sign(spread);
    return !way || column.some(({ median }, place) => place > 0 && way * (median - column[place - 1].median) < -OUT_OF_ORDER * Math.abs(spread)) ? null : column;
  }
  /** The two ends of a column's numbers, where the times of those between go up or down with them too: the one that takes longer is told. */
  function allOf(first: Own, second: Own): void {
    const column = inOrder(first);
    if (!column || ![column[0], column[column.length - 1]].every((end) => end.number === first.number || end.number === second.number)) return;
    lead.set(first.item, column.filter(({ number }) => number !== first.number).map(({ number, label, median }) => ({ label, median, ...(number === second.number ? { of: second.item } : {}) })));
    left.add(second.item);
  }
  return lead.size ? items.filter((item) => !left.has(item)).map((item) => { const numbers = lead.get(item); return numbers ? { ...item, numbers } : item; }) : [...items];
}

/** Each finding with those told in its line, for a sheet. */
export const withNumbers = <T extends { numbers?: readonly OtherNumber<T>[] }>(items: readonly T[]): T[] => items.flatMap((item) => [item, ...item.numbers?.flatMap(({ of }) => of ? [of] : []) ?? []]);

/** "32 minutes with 10, 1.3 hours with 25 and 5.1 hours with 100". */
export function otherNumbersWords(numbers: readonly Pick<OtherNumber<unknown>, "label" | "median">[], duration: (seconds: number) => string): string {
  const parts = numbers.map(({ label, median }) => `${duration(median)} with ${label}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}
