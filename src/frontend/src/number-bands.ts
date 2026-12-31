// Round LM-C125: ranges of numbers that end at round ones.
//
// The ranges of an amount ended wherever a fifth of the cases did: "Amount claimed in 4,258.25 – 48,033.59: 49% are
// rejected". Nobody sets a limit of 4,258.25, and next month's export has other ends. A range now ends at the roundest
// number near there ("4,000 or more"), and the first and the last one are open, as a filter on them is.
const numberText = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * Round LM-C183: lifts built before 1990 were "Built under 1,990", the new ones "Built of 2,015 or more". Whole numbers that all
 * could be years are written as these are.
 */
export const isYear = (value: number): boolean => Number.isInteger(value) && value >= 1850 && value <= 2100;
export const areYears = (values: readonly number[]): boolean => values.length > 1 && values.every(isYear);
/** Round LM-C340: whole numbers that are all days written as one, 20251103. */
export const areDates = (values: readonly number[]): boolean => values.length > 1 && values.every((value) => {
  const month = Math.floor(value / 100) % 100, day = value % 100;
  return isYear(Math.floor(value / 10_000)) && Number.isInteger(value) && month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(Math.floor(value / 10_000), month, 0)).getUTCDate();
});
const BEFORE = "before ", LATER = " or later";

const OPEN = /^(under|up to|over|before) /, MORE = " or more", OVER = "over ";
/** The figures of a number that are not just its size: 2 of 25,000, 4 of 25,050. */
export const digits = (value: number) => String(Math.abs(value)).replace(".", "").replace(/^0+|0+$/g, "").length;
/**
 * Round LM-C139: 600 of "over 600", which a range from 600.01 on is: "Cost of 600.01 or more go through “Quote approved”" is a
 * limit nobody has. Null where the number is no cent past a rounder one.
 */
export function pastRound(from: number): number | null {
  const round = Number((from - 0.01).toPrecision(12));
  return !Number.isInteger(from) && Number.isInteger(round) && round >= 0 && digits(round) < digits(from) ? round : null;
}
/** "600 or more", "over 600"; "2015 or later". */
export const fromWords = (from: number, years = false): string => { if (years) return `${from}${LATER}`; const past = pastRound(from); return past === null ? `${numberText(from)}${MORE}` : `${OVER}${numberText(past)}`; };
/** "under 1,000", "up to 600"; "before 1990". */
export const belowWords = (below: number, years = false): string => { if (years) return `${BEFORE}${below}`; const past = pastRound(below); return past === null ? `under ${numberText(below)}` : `up to ${numberText(past)}`; };

/** A range: the smallest and largest value held, and the round numbers it starts at and stays below, where it has them. */
export interface NumberBand { min: number; max: number; from?: number; below?: number; /** They are years. */ years?: true; /** Round LM-C209: a 0 of the column stands for none given, and is not below any number (zero-unset.ts). */ unset?: true; }

/** How far from where a fifth of the cases end a round number may be, as a share of a range's cases. */
const NEAR = 0.25;

/** The roundest number above `low` and up to `high`, of those as round the one nearest to `target`. */
export function roundest(low: number, high: number, target: number): number | null {
  // Of 0 and 0 there is no last power of ten to come to: it went on for ever where most values are 0.
  if (!(low < high)) return null;
  for (let power = Math.ceil(Math.log10(Math.max(Math.abs(low), Math.abs(high)))), last = power - 6; power >= last; power--) for (const part of [1, 0.5]) {
    const step = part * 10 ** power, near = [Math.floor(target / step), Math.ceil(target / step)].map((times) => Number((times * step).toPrecision(12))).filter((cut) => cut > low && cut <= high);
    if (near.length) return near.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0] + 0;
  }
  return null;
}

/** Ranges, five in all. */
const BANDS = 5;

/**
 * Five ranges of about as many cases each, of values in order with their cases; a value held by most cases is one by itself.
 * Round LM-C126: `limits` are numbers a range has to begin at (step-limits.ts), lowest first.
 */
export function numberBandsOf(values: readonly (readonly [value: number, cases: number])[], limits: readonly number[] = []): NumberBand[] {
  const years = areYears(values.map(([value]) => value)), total = values.reduce((sum, [, cases]) => sum + cases, 0), edges = limits.map((limit) => ({ limit, at: values.findIndex(([value]) => value >= limit) })).filter(({ at }, place, all) => at > 0 && at !== all[place - 1]?.at);
  return [0, ...edges.map(({ at }) => at)].flatMap((from, part, all) => {
    const own = values.slice(from, all[part + 1]), bands = bandsWithin(own, Math.max(1, Math.min(BANDS - edges.length, Math.round(BANDS * own.reduce((sum, [, cases]) => sum + cases, 0) / total))));
    if (part > 0) bands[0].from = edges[part - 1].limit;
    if (part < edges.length) bands[bands.length - 1].below = edges[part].limit;
    return years ? bands.map((band) => ({ ...band, years })) : bands;
  });
}

function bandsWithin(values: readonly (readonly [value: number, cases: number])[], bands: number): NumberBand[] {
  const total = values.reduce((sum, [, cases]) => sum + cases, 0), starts: number[] = [];
  let start = 0, taken = 0;
  for (let band = 1; band <= bands && start < values.length; band++) {
    // What is left, shared evenly by the bands left.
    const share = (total - taken) / (bands + 1 - band);
    let end = start, inBand = 0;
    while (end < values.length && (inBand < share || end === start)) inBand += values[end++][1];
    taken += inBand;
    starts.push(start);
    start = band === bands ? values.length : end;
  }
  const cuts = new Array<number | undefined>(starts.length + 1).fill(undefined), size = NEAR * total / bands;
  for (let band = 1; band < starts.length; band++) {
    const at = starts[band], first = starts[band - 1] + 1, last = (starts[band + 1] ?? values.length) - 1;
    // A range of one value stays one.
    if (at === first || at === last && band < starts.length - 1) continue;
    let low = at, high = at, moved = 0;
    while (low > first && (moved += values[low - 1][1]) <= size) low--;
    moved = 0;
    while (high < last && (moved += values[high][1]) <= size) high++;
    const cut = roundest(values[low - 1][0], values[high][0], values[at][0]);
    if (cut === null) continue;
    cuts[band] = cut;
    starts[band] = values.findIndex(([value]) => value >= cut);
  }
  return starts.map((from, band) => ({ min: values[from][0], max: values[(starts[band + 1] ?? values.length) - 1][0], ...(cuts[band] === undefined ? {} : { from: cuts[band] }), ...(cuts[band + 1] === undefined ? {} : { below: cuts[band + 1] }) }));
}

/** "under 1,000", "1,000 – 2,500", "4,000 or more"; `whole`: whole numbers only, "1,000 – 2,499". `open`: whether it is the first, the last of all. */
export function bandLabel({ min, max, from, below, years }: NumberBand, whole: boolean, first: boolean, last: boolean): string {
  const text = years ? String : numberText;
  if (first && below !== undefined && min !== max) return belowWords(below, years);
  if (last && from !== undefined && min !== max) return fromWords(from, years);
  if (min === max) return text(min);
  // Round LM-C181: brochures of 200, 240 and 320 pages are those "of 200 or more", not "in 200 – 320".
  if (last && !first) return fromWords(from ?? min, years);
  return `${text(from ?? min)} – ${text(below === undefined ? max : whole ? below - 1 : below)}`;
}

/** What a filter on a range asks for: nothing beyond the first and the last. */
export const bandLimits = ({ min, max, from, below, years, unset }: NumberBand, label: string): { min?: number; max?: number } =>
  /^(under|up to|before) /.test(label) ? unset ? { min, max } : { max } : label.endsWith(MORE) || label.endsWith(LATER) || label.startsWith(OVER) ? { min: from ?? min } : { min: from ?? min, max: below !== undefined && label.endsWith(` ${(years ? String : numberText)(below - 1)}`) ? below - 1 : max };

/** A range in a sentence, after its column's name: "in 1,000 – 2,500", "under 1,000", "of 4,000 or more", "of 0", "in 2015 or later". */
export const bandWords = (label: string): string => OPEN.test(label) ? label : label.endsWith(LATER) ? `in ${label}` : label.endsWith(MORE) || !label.includes(" – ") ? `of ${label}` : `in ${label}`;

/** Two ranges beside each other as one; `below`: where the higher one ends. */
export function joinedBandLabel(low: string, high: string, below?: number, last = false): string {
  const top = high.split(" – ").at(-1)!, from = low.split(" – ")[0];
  // Round LM-C181: also where the highest number is a range of its own: "200 – 240" and "320" are those "of 200 or more".
  const years = [low, high].some((label) => label.startsWith(BEFORE) || label.endsWith(LATER)) || /^\d{4} – \d{4}$/.test(low);
  if (years && (high.endsWith(LATER) || last && !OPEN.test(low))) return `${from}${LATER}`;
  // Round LM-C309: "91% of the cases with Amount of 0.01 or more" are those with one over 0.
  const past = pastRound(Number(from.replace(/,/g, "")));
  if (high.endsWith(MORE) || high.startsWith(OVER) || last && !OPEN.test(low)) return past === null ? `${from}${MORE}` : `${OVER}${numberText(past)}`;
  return OPEN.test(low) ? below === undefined ? `up to ${top}` : belowWords(below, years) : `${from} – ${top}`;
}

const RANGE = /^ (?:not )?(?:of|in|over|under|up to|at least|at most|from|between|before) [-−]?\d/;
/** Round LM-C180: whether a filter's words keep a range of this column ("Vehicle age of 10 or more"): that 14% of the cases kept have “13” and 3% of the others is that filter over again. */
export const keepsRange = (words: string, label: string): boolean => { for (let at = words.indexOf(label); at >= 0; at = words.indexOf(label, at + 1)) if (RANGE.test(words.slice(at + label.length))) return true; return false; };
