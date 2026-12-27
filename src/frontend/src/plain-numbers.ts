// Round OR: numbers read from the texts of a column without a text for each.
//
// The amounts of a bank's 1.3 million movements are 82,687 different numbers and the balances after them 1,041,392: too
// many to be numbered while the cases are read (coded-cases.ts), so that each was cut out of its long text, looked up
// among a million others and read as a number, four times over, 6 s for the two columns. A number written plainly
// ("1234.5", "-20.00") is as good as its text where all of a column's are written alike: the text can be made from it again.

const ZERO = 48, NINE = 57, POINT = 46, MINUS = 45;
/** So many digits a number of 64 bits holds whatever they are. */
const MOST_DIGITS = 15;
const TENS = Float64Array.from({ length: MOST_DIGITS + 1 }, (_, power) => 10 ** power);

/** The numbers of one column as they are read, and whether two different texts among them may be the same number. */
export class PlainNumbers {
  /** Digits after the point: the fewest and the most; whether one with a point ends with a 0. */
  private fewest = Infinity;
  private most = 0;
  private padded = false;

  /** The number written from `from` up to `to`; NaN where it is written in any other way ("1e5", "+3", "007", "-0"). */
  read(text: string, from = 0, to = text.length): number {
    let at = from, whole = 0, digits = 0;
    const minus = text.charCodeAt(at) === MINUS;
    if (minus) at++;
    const first = at;
    for (; at < to; at++) { const code = text.charCodeAt(at); if (code < ZERO || code > NINE) break; whole = 10 * whole + code - ZERO; }
    digits = at - first;
    if (digits === 0 || digits > 1 && text.charCodeAt(first) === ZERO) return NaN;
    let decimals = 0;
    if (at < to) {
      if (text.charCodeAt(at) !== POINT) return NaN;
      const point = at++;
      for (; at < to; at++) { const code = text.charCodeAt(at); if (code < ZERO || code > NINE) return NaN; whole = 10 * whole + code - ZERO; }
      decimals = at - point - 1;
      if (decimals === 0) return NaN;
      if (text.charCodeAt(at - 1) === ZERO) this.padded = true;
    }
    if (minus && whole === 0) return NaN;
    const long = digits + decimals > MOST_DIGITS ? this.long(text.slice(from, to)) : 0;
    if (Number.isNaN(long)) return NaN;
    if (decimals < this.fewest) this.fewest = decimals;
    if (decimals > this.most) this.most = decimals;
    if (long) return long;
    const value = decimals ? whole / TENS[decimals] : whole;
    return minus ? -value : value;
  }

  /** Round OT: a number of more digits ("40.79542637216738", a latitude), where it is the text the number has; else NaN. */
  private long(text: string): number { const value = Number(text); return String(value) === text ? value : NaN; }

  /** Whether each number read has one text only: all have as many decimals ("12.50"), or none has more than it needs ("12.5"). */
  get alike(): boolean { return !this.padded || this.fewest === this.most; }
  /** The digits after the point where all have as many, else null. */
  get decimals(): number | null { return this.fewest === this.most ? this.most : null; }
}

/** What is known of a column of such numbers: the number of each event (NaN: none), and the digits after the point where all have as many. */
export interface NumbersOfEvents { values: Float64Array; decimals: number | null; }
/** The text such a number has. */
export const plainText = (value: number, decimals: number | null): string => decimals === null ? String(value) : value.toFixed(decimals);
