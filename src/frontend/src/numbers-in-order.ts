// Round LM-C167: the larger the batch, the longer the milling, in one line.
//
// A column with a few numbers (batches of 10, 25, 50, 100 and 250, stays of 1 to 7 nights) is told value by value: "250:
// 13 hours, the others 1.6", "100: 5.1 hours, the others 1.7", "10: 32 minutes, the others 3.3 hours". They took four of
// the five lines, and nobody saw at a glance that it is one finding. Where the times go up (or down) with the number, the
// value that makes the most of it is told, with the times of the others beside it.
const NUMBER = /^[+-]?\d+(?:\.\d+)?$/;
/** Values that stand out by themselves before they are said to be in order: any two are. */
const FEWEST = 3;
/** Two neighbours may be this share of the whole difference the wrong way round. */
const OUT_OF_ORDER = 0.05;

/** What is asked of a finding: which column's it is at which place, and its value as told with its typical time (seconds). */
export interface Placed { place: string; value: string; label: string; from?: number; median: number; }
/** Another number of the column: its words ("10", "35,000 – 49,999"), its typical time, and the finding it would have been. */
export interface OtherNumber<T> { label: string; median: number; of: T; }

/** "10" of "“10”", "35,000 – 49,999" of "in 35,000 – 49,999". */
export const bareNumber = (words: string): string => words.trim().replace(/^(?:in|of) /, "").replace(/^“(.*)”$/, "$1");

/** `items` (the first told first), those of one column's numbers at one place as one: the first, with the others by their number. */
export function numbersInOrder<T extends { numbers?: readonly OtherNumber<T>[] }>(items: readonly T[], placed: (item: T) => Placed): T[] {
  const places = new Map<string, { item: T; at: Placed; number: number }[]>();
  for (const item of items) {
    const at = placed(item), number = at.from ?? (NUMBER.test(at.value.trim()) ? Number(at.value) : NaN);
    if (Number.isNaN(number)) continue;
    const own = places.get(at.place);
    if (own) own.push({ item, at, number }); else places.set(at.place, [{ item, at, number }]);
  }
  const lead = new Map<T, readonly OtherNumber<T>[]>(), left = new Set<T>();
  for (const own of places.values()) {
    if (own.length < FEWEST) continue;
    const [first] = own, sorted = [...own].sort((a, b) => a.number - b.number), way = Math.sign(sorted[sorted.length - 1].at.median - sorted[0].at.median);
    const spread = Math.abs(sorted[sorted.length - 1].at.median - sorted[0].at.median);
    if (!way || sorted.some(({ at }, place) => place > 0 && way * (at.median - sorted[place - 1].at.median) < -OUT_OF_ORDER * spread)) continue;
    lead.set(first.item, sorted.filter((other) => other !== first).map(({ item, at }) => ({ label: at.label, median: at.median, of: item })));
    for (const other of own.slice(1)) left.add(other.item);
  }
  return lead.size ? items.filter((item) => !left.has(item)).map((item) => { const numbers = lead.get(item); return numbers ? { ...item, numbers } : item; }) : [...items];
}

/** Each finding with those told in its line, for a sheet. */
export const withNumbers = <T extends { numbers?: readonly OtherNumber<T>[] }>(items: readonly T[]): T[] => items.flatMap((item) => [item, ...item.numbers?.map(({ of }) => of) ?? []]);

/** "32 minutes with 10, 1.3 hours with 25 and 5.1 hours with 100". */
export function otherNumbersWords(numbers: readonly Pick<OtherNumber<unknown>, "label" | "median">[], duration: (seconds: number) => string): string {
  const parts = numbers.map(({ label, median }) => `${duration(median)} with ${label}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}
